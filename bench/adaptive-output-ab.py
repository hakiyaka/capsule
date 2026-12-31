"""Offline two-observation full-stdio comparison. Requires Node and cached tiktoken/o200k_base.
No provider, CLI account, hooks or network. Output file is optional; all data synthetic.
"""
import argparse, hashlib, json, os, pathlib, shutil, subprocess, tempfile
import tiktoken
P=pathlib.Path
def encode(v): return json.dumps(v,separators=(",",":"),ensure_ascii=False)
enc=tiktoken.get_encoding("o200k_base")
def tokens(v): return len(enc.encode(v,disallowed_special=()))
def sha(s): return hashlib.sha256(s.encode()).hexdigest()
def log(n): return "".join(f"progress test {i} value {n}\n" for i in range(1,81))+f"RESULT: batch {n} complete\n"
def display(stdout): return "# stdout\n"+stdout+"\n# stderr\n"
def reconstruct(v): return "\n".join(x.split(" | ",1)[1] for x in v["excerpt"].split("\n"))
def marker(n): return f"RESULT: batch {n} complete"

class Client:
    def __init__(self,checkout,enabled,cwd,temp):
        node=shutil.which("node")
        self.p=subprocess.Popen([node,"--no-warnings",str(checkout/"mcp/server.cjs")],cwd=cwd,
           env={**{k:os.environ[k] for k in ["PATH","SystemRoot"] if k in os.environ},
           "HOME":str(temp),"CODEX_HOME":str(temp/"codex"),"CAPSULE_STATE":str(temp/"state"),
           "CAPSULE_ADAPTIVE_OUTPUT":"1" if enabled else "0"},
           stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf8")
        self.i=0; self.calls=[]
        init=self.rpc("initialize",{"protocolVersion":"2025-03-26","capabilities":{}})
        listed=self.rpc("tools/list",{})
        self.startup=tokens(init["instructions"])+tokens(encode(listed["tools"]))
    def rpc(self,method,p):
        self.i+=1
        self.p.stdin.write(encode({"jsonrpc":"2.0","id":self.i,"method":method,"params":p})+"\n"); self.p.stdin.flush()
        b=json.loads(self.p.stdout.readline()); assert b["id"]==self.i and "result" in b,b
        return b["result"]
    def call(self,action,fields):
        p={"name":"capsule","arguments":{"action":action,"payload":fields}}
        r=self.rpc("tools/call",p); assert not r.get("isError"),r
        text=r["content"][0]["text"]
        self.calls.append({"action":action,"request":p,"response":text,"request_tokens":tokens(encode(p)),"response_tokens":tokens(text)})
        try: return json.loads(text)
        except ValueError: return text
    def close(self):
        self.p.stdin.close(); self.p.wait(timeout=15); self.p.stdout.close()
def mcp(kind,tasks,checkout,fixture,dir):
    dir.mkdir(); enabled=kind=="candidate"; c=Client(checkout,enabled,fixture,dir)
    try:
        scope={"adaptive_scope":c.call("adaptive",{"operation":"open","cwd":str(fixture)})["scope"]} if enabled else {}
        observed=[]
        for n,need in enumerate(tasks,1):
            (fixture/"log.txt").write_text(log(n))
            got=c.call("run",{"command":"node","args":["read.cjs"],**scope})
            assert isinstance(got,dict) and got["exit_code"]==0
            (fixture/"log.txt").write_text("changed since observation\n")
            value=got["output"]
            if need=="full" and value!=display(log(n)):
                page=c.call("expand",{"capsule_id":got["capsule_id"],"start_line":1,"end_line":99999,"max_chars":14000,**scope})
                assert not page["truncated"]; value=reconstruct(page)
            if need=="full": assert value==display(log(n)); observed.append(sha(log(n)))
            else: assert marker(n) in value; observed.append(marker(n))
        if enabled: c.call("adaptive",{"operation":"close","scope":scope["adaptive_scope"]})
        inp=sum(x["response_tokens"] for x in c.calls); req=sum(x["request_tokens"] for x in c.calls)
        return {"total_proxy":inp+req,"response":inp,"request":req,"plus_schema":c.startup+inp+req,
                "schema_and_instructions_once":c.startup,"correct":observed,"calls":c.calls}
    finally: c.close()
def native(tasks,fixture):
    calls=[]; observed=[]
    for n,need in enumerate(tasks,1):
        (fixture/"log.txt").write_text(log(n))
        cmd="node read.cjs"+("" if need=="full" else " | grep '^RESULT:'")
        # Pipefail preserves source failure through the simple projection control.
        p=subprocess.run(["bash","-o","pipefail","-c",cmd],cwd=fixture,capture_output=True)
        assert p.returncode==0 and not p.stderr
        s=p.stdout.decode(); (fixture/"log.txt").write_text("changed since observation\n")
        if need=="full": assert s==log(n); observed.append(sha(s))
        else: assert s.rstrip("\n")==marker(n); observed.append(marker(n))
        req={"name":"exec_command","arguments":{"cmd":cmd}}
        resp=encode({"stdout":s,"stderr":p.stderr.decode(),"exit_code":p.returncode})
        calls.append({"action":"exec_command","request":req,"response":resp,"request_tokens":tokens(encode(req)),"response_tokens":tokens(resp)})
    return {"total_proxy":sum(x["request_tokens"]+x["response_tokens"] for x in calls),"correct":observed,"calls":calls}
def main():
    ap=argparse.ArgumentParser(description=__doc__); ap.add_argument("--stock-root",type=P,required=True)
    ap.add_argument("--candidate-root",type=P,default=P(__file__).resolve().parents[1]); ap.add_argument("--out",type=P)
    args=ap.parse_args(); result={"method":"o200k_base(public name+arguments JSON plus model-visible reply text); separate tool schemas+instructions once; transcripts not provider usage. Direct ordinary control does not include its host's schema. The direct filtered/full choice is task aware, a strong baseline rather than a universal router.","node":subprocess.check_output(["node","--version"],text=True).strip(),"cases":{}}
    with tempfile.TemporaryDirectory(prefix="adaptive-ab-") as td:
        wd=P(td); fixture=wd/"project"; fixture.mkdir()
        (fixture/"read.cjs").write_text("process.stdout.write(require('node:fs').readFileSync('log.txt'))\n")
        for label,tasks in [("full_full",["full","full"]),("full_summary",["full","summary"]),("summary_summary",["summary","summary"])]:
            row=result["cases"][label]={}
            row["stock"]=mcp("stock",tasks,args.stock_root.resolve(),fixture,wd/(label+"-stock"))
            row["candidate"]=mcp("candidate",tasks,args.candidate_root.resolve(),fixture,wd/(label+"-adaptive"))
            row["ordinary"]=native(tasks,fixture)
            assert row["stock"]["correct"]==row["candidate"]["correct"]==row["ordinary"]["correct"]
            print(label,{k:{"calls":len(v["calls"]),"total":v["total_proxy"],"with_schema":v.get("plus_schema")} for k,v in row.items()})
    if args.out: args.out.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n")
if __name__=="__main__": main()
