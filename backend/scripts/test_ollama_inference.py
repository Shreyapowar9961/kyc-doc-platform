import urllib.request
import json
import time

t0 = time.perf_counter()
payload = json.dumps({
    "model": "qwen2.5:1.5b",
    "prompt": "Respond with: Ollama Qwen2.5 1.5B is fully operational.",
    "stream": False,
    "options": {"temperature": 0.1, "num_predict": 50}
}).encode("utf-8")

req = urllib.request.Request(
    "http://127.0.0.1:11434/api/generate",
    data=payload,
    headers={"Content-Type": "application/json"}
)

with urllib.request.urlopen(req, timeout=30) as resp:
    res = json.loads(resp.read().decode("utf-8"))
    lat = (time.perf_counter() - t0) * 1000
    print(f"Cold start inference ({lat:.1f}ms): {res.get('response').strip()}")
