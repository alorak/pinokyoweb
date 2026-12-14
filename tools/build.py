"""Build only. Convert the pinned Turkish pack into static browser assets."""
import hashlib
import json
from pathlib import Path
import re
import shutil
import tarfile
import tempfile
import time
import urllib.request

import numpy as np
import onnxruntime as ort
import sentencepiece as spm
import soundfile as sf
import torch

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
PACK_URL = "https://huggingface.co/optimotion/suzi-voice-packs/resolve/main/pocket-tts-tr-v1.tar.gz"
PACK_SHA = "ace851da355e01a6832244c2fe2ec182eb23517463b37f3551284f53fca513a3"
SOURCE_REV = "fcbd37c"
SOURCE = "https://huggingface.co/wite-tech/pocket-tts-turkish/resolve/" + SOURCE_REV + "/"
WEB = "https://huggingface.co/spaces/KevinAHM/pocket-tts-web/resolve/3cf6daa623e2b09992c972cab32568ee8679a154/"
DTYPES = {"float32": np.dtype("<f4"), "int64": np.dtype("<i8"), "bool": np.dtype("bool")}

def fetch(url, path, sha=None):
    print("Download:", url, flush=True)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent":"PinokyoWeb-build/0.1"}), timeout=120) as r, path.open("wb") as out:
                shutil.copyfileobj(r, out, 1024 * 1024)
            digest = hashlib.file_digest(path.open("rb"), "sha256").hexdigest()
            if sha and digest != sha:
                raise ValueError(f"SHA256 mismatch for {path.name}: {digest}")
            print(path.name, path.stat().st_size, digest, flush=True)
            return
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)

def unpack(archive, folder):
    folder.mkdir()
    with tarfile.open(archive, "r:gz") as tar:
        total = 0
        for member in tar:
            if member.isdir():
                continue
            if not member.isfile():
                raise ValueError("Unexpected archive member: " + member.name)
            dest = (folder / member.name).resolve()
            if not dest.is_relative_to(folder.resolve()):
                raise ValueError("Unsafe archive path")
            total += member.size
            if total > 1_000_000_000:
                raise ValueError("Model archive exceeds 1 GB")
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as src, dest.open("wb") as out:
                shutil.copyfileobj(src, out)

def pick(folder, *names, required=True):
    for name in names:
        matches = list(folder.rglob(name))
        if len(matches) == 1:
            return matches[0]
        if len(matches) > 1:
            raise ValueError("Ambiguous file " + name)
    if required:
        raise FileNotFoundError(str(names))
    return None

def session(path):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])

def old_shapes(source, name):
    block = re.search(r"const\s+" + name + r"\s*=\s*\{(.*?)\n\s*\};", source, re.S)
    if not block:
        return {}
    return {k: ([int(x) for x in shape.split(",") if x.strip()], dtype)
            for k, shape, dtype in re.findall(r"(state_\d+)\s*:\s*\{\s*shape\s*:\s*\[([^\]]*)\]\s*,\s*dtype\s*:\s*['\"]([^'\"]+)", block.group(1))}

def manifest(sess, ignored, legacy, supplied=None):
    supplied = {x["input_name"]: x for x in (supplied or [])}
    outputs = {o.name for o in sess.get_outputs()}
    result = []
    for inp in sess.get_inputs():
        if inp.name in ignored:
            continue
        dtype = {"tensor(float)":"float32","tensor(int64)":"int64","tensor(bool)":"bool"}.get(inp.type)
        if dtype not in DTYPES:
            raise ValueError("Unsupported graph state dtype " + inp.type)
        spec = supplied.get(inp.name, {})
        known = legacy.get(inp.name)
        if "shape" in spec:
            shape = spec["shape"]
        elif all(isinstance(d, int) for d in inp.shape):
            shape = inp.shape
        elif known and len(known[0]) == len(inp.shape):
            shape = [d if isinstance(d, int) else known[0][i] for i,d in enumerate(inp.shape)]
        else:
            raise ValueError("Unknown dynamic state shape: " + inp.name + str(inp.shape))
        if len(shape) != len(inp.shape) or any(isinstance(d,int) and d != s for d,s in zip(inp.shape,shape)):
            raise ValueError("State shape mismatch " + inp.name)
        output = spec.get("output_name", "out_" + inp.name)
        if output not in outputs:
            raise ValueError("Cannot map state output " + output)
        # Legacy cache convention: five-dimensional K/V cache, initial NaN;
        # boolean first-frame flags true, all other streaming buffers zero.
        fill = spec.get("fill", "nan" if dtype=="float32" and len(shape)==5 else "ones" if dtype=="bool" else "zeros")
        result.append(dict(input_name=inp.name,output_name=output,dtype=dtype,shape=shape,fill=fill))
    return result

def init(entries):
    result = {}
    for entry in entries:
        shape, dtype, fill = entry["shape"], DTYPES[entry["dtype"]], entry["fill"]
        if fill == "empty":
            if 0 not in shape:
                raise ValueError(f"Empty state must have a zero dimension: {entry}")
            result[entry["input_name"]] = np.empty(shape, dtype=dtype)
        elif fill in ("nan", "ones", "zeros"):
            result[entry["input_name"]] = np.full(
                shape, {"nan": np.nan, "ones": 1, "zeros": 0}[fill], dtype=dtype)
        else:
            raise ValueError(f"Unsupported initial state fill: {entry}")
    return result

def check_names(sess, names, outputs):
    actual = {i.name for i in sess.get_inputs()}
    if not set(names).issubset(actual) or not set(outputs).issubset({o.name for o in sess.get_outputs()}):
        raise ValueError("Incompatible ONNX graph names: " + str(actual))

def build():
    shutil.rmtree(DIST, ignore_errors=True)
    shutil.copytree(ROOT / "site", DIST)
    model = DIST / "model"
    model.mkdir()
    vendor = DIST / "vendor"
    vendor.mkdir()
    runtime = ROOT / "node_modules/onnxruntime-web/dist"
    for file in runtime.iterdir():
        if file.is_file() and (file.suffix in (".wasm",".mjs") or file.name=="ort.min.js"):
            shutil.copy2(file, vendor / file.name)
    if not (vendor / "ort.min.mjs").is_file():
        raise ValueError("ONNX Runtime Web bundle missing")
    license_path = ROOT / "node_modules/onnxruntime-web/LICENSE"
    if license_path.exists():
        shutil.copy2(license_path, vendor / "ONNX-RUNTIME-LICENSE")
    with tempfile.TemporaryDirectory() as tmp:
        temp = Path(tmp)
        archive = temp / "model.tar.gz"
        fetch(PACK_URL, archive, PACK_SHA)
        extracted = temp / "pack"
        unpack(archive, extracted)
        print("Archive files:", [str(p.relative_to(extracted)) for p in extracted.rglob("*") if p.is_file()], flush=True)
        attribution = pick(extracted,"ATTRIBUTION.txt",required=False)
        if attribution:
            shutil.copy2(attribution, model/"ATTRIBUTION.txt")
        names = {
            "main": ("flow_lm_main_int8.onnx","flow_lm_main.onnx"),
            "flow": ("flow_lm_flow_int8.onnx","flow_lm_flow.onnx"),
            "text": ("text_conditioner.onnx","text_conditioner_int8.onnx"),
            "decoder": ("mimi_decoder.onnx","mimi_decoder_int8.onnx"),
        }
        files = {}
        for key,candidates in names.items():
            source = pick(extracted,*candidates)
            files[key] = source.name
            shutil.copy2(source,model/source.name)
        fetch(SOURCE+"tokenizer.model",model/"tokenizer.model")
        packed_tokenizer = pick(extracted,"tokenizer.model",required=False)
        if packed_tokenizer and packed_tokenizer.read_bytes() != (model/"tokenizer.model").read_bytes():
            raise ValueError("Turkish tokenizer mismatch")
        fetch(WEB+"sentencepiece.js",vendor/"sentencepiece.js")
        fetch(WEB+"CODE-LICENSE",vendor/"SENTENCEPIECE-LICENSE")
        legacy_file = temp/"legacy-worker.js"
        fetch(WEB+"inference-worker.js",legacy_file)
        legacy = legacy_file.read_text()
        legacy_main = old_shapes(legacy,"FLOW_LM_STATE_SHAPES")
        legacy_decoder = old_shapes(legacy,"MIMI_DECODER_STATE_SHAPES")
        metadata = pick(extracted,"bundle.json",required=False)
        metadata = json.loads(metadata.read_text()) if metadata else {}
        main = session(model/files["main"])
        flow = session(model/files["flow"])
        decoder = session(model/files["decoder"])
        text_session = session(model/files["text"])
        check_names(main,["sequence","text_embeddings"],["conditioning","eos_logit"])
        check_names(flow,["c","s","t","x"],["flow_dir"])
        check_names(decoder,["latent"],[])
        check_names(text_session,["token_ids"],[])
        a = manifest(main,{"sequence","text_embeddings"},legacy_main,metadata.get("flow_lm_state_manifest"))
        b = manifest(decoder,{"latent"},legacy_decoder,metadata.get("mimi_state_manifest"))
        if not a or not b:
            raise ValueError("Missing streaming state")
        # Use original weights and original built-in WAV for the speaker projection and BOS.
        # No English voice state or substitute is permitted.
        original = temp/"original"
        (original/"voices").mkdir(parents=True)
        for f in ("config.yaml","model.safetensors","voices/male_1.wav"):
            fetch(SOURCE+f,original/f)
        shutil.copy2(model/"tokenizer.model",original/"tokenizer.model")
        from pocket_tts_turkish import TurkishTTS
        tts = TurkishTTS.from_pretrained(original,device="cpu")
        voice, rate = sf.read(original/"voices/male_1.wav", dtype="float32", always_2d=True)
        voice = voice.mean(axis=1)
        if rate != 24000:
            from scipy.signal import resample_poly
            from math import gcd
            d=gcd(rate,24000)
            voice=resample_poly(voice,24000//d,rate//d).astype(np.float32)
        with torch.no_grad():
            prompt=tts._model._encode_audio(torch.from_numpy(voice).reshape(1,1,-1))
            if tts._model.flow_lm.insert_bos_before_voice:
                prompt=torch.cat([tts._model.flow_lm.bos_before_voice,prompt],dim=1)
        prompt=prompt.detach().cpu().numpy().astype(np.float32)
        if prompt.ndim!=3 or prompt.shape[-1]!=1024 or not np.isfinite(prompt).all():
            raise ValueError("Invalid male_1 conditioning")
        print("Flow state manifest:", json.dumps(a), flush=True)
        print("Decoder state manifest:", json.dumps(b), flush=True)
        state=init(a)
        init(b)
        result=dict(zip([o.name for o in main.get_outputs()],main.run(None,{"sequence":np.empty((1,0,32),np.float32),"text_embeddings":prompt,**state})))
        for i,e in enumerate(a):
            arr=result[e["output_name"]]
            e["shape"]=list(arr.shape)
            e["file"]="male_1-state-%02d.bin"%i
            arr.astype(DTYPES[e["dtype"]],copy=False).tofile(model/e["file"])
        tokenizer=spm.SentencePieceProcessor(model_file=str(model/"tokenizer.model"))
        sample="[sakin] merhaba, nasılsınız?"
        manifest_data=dict(voice="male_1",rate=24000,files=files,main_state=a,decoder_state=b,tokenizer_test=dict(text=sample,ids=tokenizer.encode(sample)),source_revision=SOURCE_REV,pack_sha256=PACK_SHA)
        (model/"manifest.json").write_text(json.dumps(manifest_data,ensure_ascii=False,indent=2))
        print("Static model assets ready:", sum(p.stat().st_size for p in model.iterdir()),"bytes",flush=True)
    # Version the service worker from the actual site and model manifest.
    version = hashlib.sha256()
    for p in sorted((ROOT/"site").rglob("*")):
        if p.is_file():
            version.update(p.read_bytes())
    version.update((model/"manifest.json").read_bytes())
    sw = DIST/"sw.js"
    sw.write_text(sw.read_text().replace("BUILD_VERSION",version.hexdigest()[:16]))
    (DIST/".nojekyll").touch()

if __name__=="__main__":
    build()
