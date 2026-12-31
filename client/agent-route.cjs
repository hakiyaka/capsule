'use strict';

// Optional owner-side adapter. There is deliberately no file, shell, network,
// subprocess, persistent state, JSON-RPC server, host hook, or global grant.
const { createHash } = require('node:crypto');

const LIMITS = Object.freeze({ minRefBytes: 512, textBytes: 256 * 1024,
  retainedBytes: 512 * 1024, entries: 16, leaseMs: 5 * 60 * 1000, callTimeoutMs: 5000 });
const ID = /^cap_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DUMMY = 'cap_00000000-0000-4000-8000-000000000000';
function prefix(s) { let out='',n=0; for (const ch of s) { if (n++===160) break; out+=ch; } return out; }
const ref = (id,preview,bytes) => Object.freeze({kind:'reference',capsule_id:id,preview,bytes});
const wireBytes = x => Buffer.byteLength(JSON.stringify(x),'utf8');
const empty = kind => Object.freeze({ kind });
const inline = text => Object.freeze({ kind: 'inline', text });
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const sameKeys = (o, keys) => object(o) && Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o,k));
function validScope(s) {
  // Opaque host identity: do not re-create scopes from JSON, paths or labels
  // received from the model. Identical names alone are never the same grant.
  return Object.isFrozen(s) && sameKeys(s,['project','session','recipient']) &&
    ['project','session','recipient'].every(k => {
      const d=Object.getOwnPropertyDescriptor(s,k);
      return d && typeof d.value==='string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(d.value);
    });
}
function decode(r, maxChars) {
  if (!object(r) || r.isError === true || (r.resultType !== undefined && r.resultType !== 'complete') ||
      !Array.isArray(r.content) || r.content.length !== 1) return null;
  const b=r.content[0];
  if (!object(b) || b.type!=='text' || typeof b.text!=='string' || b.text.length>maxChars) return null;
  try { const v=JSON.parse(b.text); return object(v) ? v : null; } catch { return null; }
}
/**
 * Construct inside the trusted host. `scope` is a fresh frozen object with
 * project, session, recipient IDs. getAccess({scope,bytes,sha256}) must CHECK
 * the actual destination and permission for this exact evidence, not echo an
 * untrusted request. Only a trusted, dedicated recipient connection may be
 * returned, and only if the recipient's live tool surface can call its expand.
 *
 * route/recover consume no credential and launch no host. `route` transfers
 * only an explicitly selected string. The host owns the destination and must
 * not route output to any other target. Recheck authorization at delivery.
 */
function createAgentRouter({scope, getAccess, deliver, timeoutMs=LIMITS.callTimeoutMs}={}) {
  if (!validScope(scope) || typeof getAccess!=='function' || (deliver!==undefined && typeof deliver!=='function')) throw new TypeError('A frozen host scope and a live access check are required.');
  if (!Number.isInteger(timeoutMs) || timeoutMs<10 || timeoutMs>LIMITS.callTimeoutMs) throw new TypeError('Invalid local timeout.');
  const leased=new Map(), timedOut=new WeakSet();
  let total=0, closed=false, probing=false;
  function forget(id) {
    const e=leased.get(id);
    if (!e) return;
    clearTimeout(e.timer); leased.delete(id); total-=e.proof.bytes;
  }
  function close() { closed=true; for (const id of leased.keys()) forget(id); }
  function permissions(proof) {
    if (closed) return null;
    try {
      const p=getAccess(proof);
      if (closed || !object(p) || p.scope!==scope || p.allowText!==true) return null;
      return {connection:p.privateToRecipient===true && p.canExpand===true && p.allowTransient===true &&
        object(p.connection) && typeof p.connection.callTool==='function' && !timedOut.has(p.connection) ? p.connection : null};
    } catch { return null; }
  }
  const fallback = (proof,text) => permissions(proof) ? inline(text) : empty('withheld');
  const live = (proof,connection) => permissions(proof)?.connection === connection;
  async function invoke(proof,connection,action,payload,max) {
    if (!live(proof,connection)) return null;
    const args=payload ? {action,payload} : {action};
    let timer;
    try {
      // A timed-out pack may still finish. Never retry on that connection;
      // the host owns any underlying transport cancellation/termination.
      const pending=connection.callTool({name:'capsule',arguments:args});
      const timeout=new Promise(resolve=>{ timer=setTimeout(()=>{timedOut.add(connection);resolve(null);},timeoutMs); });
      const r=await Promise.race([pending,timeout]);
      return live(proof,connection) ? decode(r,max) : null;
    } catch { return null; } finally { clearTimeout(timer); }
  }
  // Maximum JSON string escape is six code units per byte, plus the envelope.
  const read = (proof,con,id) => invoke(proof,con,'expand',{capsule_id:id},6*proof.bytes+32);
  async function route(text) {
    if (closed) return empty('withheld');
    if (typeof text!=='string' || text.length>LIMITS.textBytes) return empty('unsupported');
    const bytes=Buffer.byteLength(text,'utf8');
    if (bytes>LIMITS.textBytes || Buffer.from(text,'utf8').toString('utf8')!==text) return empty('unsupported');
    const proof=Object.freeze({scope,bytes,sha256:createHash('sha256').update(text,'utf8').digest('hex')});
    const p=permissions(proof);
    if (!p) return empty('withheld');
    const c=p.connection;
    if (!c || probing || bytes<LIMITS.minRefBytes) return fallback(proof,text);
    const preview=prefix(text);
    if (wireBytes(ref(DUMMY,preview,bytes))+64 >= wireBytes(inline(text))) return fallback(proof,text);
    probing=true;
    try { return await routeThrough(proof,text,preview,c); } finally { probing=false; }
  }
  async function routeThrough(proof,text,preview,c) {
    const {bytes}=proof;
    const d=await invoke(proof,c,'doctor',null,1024);
    if (!d || !['portable','portable-sources','portable-project'].includes(d.profile) || d.persistence!==false) return fallback(proof,text);
    const pack=await invoke(proof,c,'pack',{text},4096);
    if (!pack || typeof pack.capsule_id!=='string' || pack.capsule_id.length!==40 || !ID.test(pack.capsule_id) || pack.bytes!==bytes ||
        pack.preview!==preview ||
        pack.truncated !== (pack.preview.length!==text.length) || leased.has(pack.capsule_id)) return fallback(proof,text);
    const id=pack.capsule_id;
    const opened=await read(proof,c,id);
    if (!sameKeys(opened,['text']) || opened.text!==text || !live(proof,c)) return fallback(proof,text);
    while (leased.size && (leased.size>=LIMITS.entries || total+bytes>LIMITS.retainedBytes)) forget(leased.keys().next().value);
    const entry={c, proof, text, expires: performance.now()+LIMITS.leaseMs, timer:null};
    entry.timer=setTimeout(()=>{if(leased.get(id)===entry) forget(id);},LIMITS.leaseMs);
    entry.timer.unref(); leased.set(id,entry); total+=bytes;
    return ref(id,preview,bytes);
  }
  async function recover(id) {
    if (closed) return empty('withheld');
    if (typeof id!=='string' || id.length!==40 || !ID.test(id)) return empty('unavailable');
    const e=leased.get(id);
    if (!e || e.expires<=performance.now()) { forget(id); return empty('unavailable'); }
    const p=permissions(e.proof);
    if (!p) { forget(id); return empty('withheld'); }
    let readBack=null;
    if (p.connection===e.c && !probing) {
      probing=true; try { readBack=await read(e.proof,e.c,id); } finally { probing=false; }
    }
    if (!permissions(e.proof)) { forget(id); return empty('withheld'); }
    if (leased.get(id)!==e || e.expires<=performance.now()) return empty('unavailable');
    // Valid recipient but expired/evicted/replaced backend or byte mismatch:
    // return only the ORIGINAL authorized string, never unexpected bytes.
    return inline(sameKeys(readBack,['text']) && readBack.text===e.text ? readBack.text : e.text);
  }
  // Optional real delegation boundary: deliver is permanently bound by the host,
  // never selected by evidence/tool data. After an ambiguous send do not retry.
  async function handoff(text) {
    if (typeof deliver!=='function') return empty('unsupported');
    const message=await route(text);
    if (message.kind!=='reference' && message.kind!=='inline') return message;
    const e=message.kind==='reference' && leased.get(message.capsule_id);
    const proof=e?.proof || Object.freeze({scope,bytes:Buffer.byteLength(text,'utf8'),
      sha256:createHash('sha256').update(text,'utf8').digest('hex')});
    const p=permissions(proof);
    if (!p) return empty('withheld');
    const m=message.kind==='reference' && (!e || e.expires<=performance.now() || p.connection!==e.c)
      ? inline(text) : message;
    try { await deliver(scope,m); }
    catch { return empty('unconfirmed'); }
    return Object.freeze({kind:'accepted',mode:m.kind});
  }
  return Object.freeze({route,recover,handoff,close});
}
module.exports={createAgentRouter,LIMITS};
