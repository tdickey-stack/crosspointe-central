import {randomBytes} from 'node:crypto';
import {formData} from './portal.mjs';
import {samplePage,examplePolicy,watchPolicy} from './sample-page.mjs';
import {deviceKey,knownExample} from './return-visits.mjs';

const random=()=>randomBytes(32).toString('base64url');
const inputs=['firstName','lastName','email','phone'];
const allowed=['csrf',...inputs,'adult','attendance','updates','sms'];
const paths=['/connect','/reconnect','/disconnect','/expire','/rotate','/unlink'];
const redirect=res=>res.writeHead(303,{Location:'/'}).end();
const cookie=(res,value,seconds)=>res.setHeader('Set-Cookie',
  'cc_return='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds);

// Only mounted on the local simulator. The browser token models an observed
// device identifier. It must never stand in for a verified UniFi connection.
export function returnGuestHandler(store,now) {
  if (!store.saved || !store.simulated) throw Error('Saved simulation only');
  const sessions=new Map();
  return async(req,res)=>{
    const fail=status=>res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8'})
      .end('The saved preview could not accept this request. Reopen the guest preview.');
    const get=req.method==='GET' && req.url==='/';
    const statusCheck=req.method==='GET' && req.url==='/status';
    if (!get && !statusCheck && !(req.method==='POST' && paths.includes(req.url))) return fail(404);
    const cookies=req.headers.cookie?.split(/;\s*/).filter(v=>v.startsWith('cc_return='))??[];
    if (cookies.length>1) return fail(403);
    let token=cookies[0]?.slice('cc_return='.length);
    if (!/^[\w-]{43}$/.test(token??'')) token=null;
    let key=token && deviceKey(token);
    const at=now();
    for (const [id,value] of sessions) if (value.until<=at) sessions.delete(id);
    let session=sessions.get(key);
    const connection=token && store.connection(token);
    if (statusCheck) {
      // Only report the simulated pass status. An old tab after a process
      // restart needs a new form token even if the cookie still matches.
      return res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'}).end(
        session && !session.fresh && connection ? connection : 'reload');
    }
    if (get) {
      if (!connection && !session?.fresh) {
        // An unknown value cannot fix the next device identity.
        token=random();
        key=deviceKey(token);
        cookie(res,token,3600);
        session=undefined;
      }
      if (!session) {
        if (sessions.size>=500) sessions.delete(sessions.keys().next().value);
        session={csrf:random(),fresh:!connection,until:at+3600000};
        sessions.set(key,session);
      }
      res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"+
        (connection ? watchPolicy : examplePolicy));
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(samplePage({
        csrf:session.csrf,choices:{},registrationPreview:true,simulated:true,saved:true,connection}));
    }
    if (!session || req.headers.origin!=='http://'+req.headers.host) return fail(403);
    let input;
    try { input=await formData(req); } catch { return fail(400); }
    if (sessions.get(key)!==session || input.get('csrf')!==session.csrf ||
        input.size!==new Set(input.keys()).size || session.until<=now()) return fail(403);
    session.csrf=random();
    if (req.url==='/connect') {
      if (!session.fresh || connection || !store.available()) return fail(409);
      const contact=Object.fromEntries(inputs.map(name=>[name,input.get(name)]));
      if (!knownExample(contact) || input.get('adult')!=='yes' || input.get('attendance')!=='agree-v2' ||
          [...input.keys()].some(name=>!allowed.includes(name)) ||
          ['updates','sms'].some(name=>input.has(name) && input.get(name)!=='yes')) return fail(422);
      // Rotate at registration. Old forms and copied pre-registration cookies
      // cannot act on the saved phone.
      const device=random();
      store.register({device,contact,choices:{visits:true,email:input.has('updates'),sms:input.has('sms')}});
      sessions.delete(key);
      cookie(res,device,30*86400);
    } else {
      if (session.fresh || input.size!==1 || !store.connection(token)) return fail(403);
      if (req.url==='/unlink') store.withdraw(token);
      else {
        const action=req.url==='/rotate'?'forget':req.url.slice(1);
        if (!store.phoneAction(token,action)) return redirect(res);
      }
      if (req.url==='/rotate' || req.url==='/unlink') {
        sessions.delete(key);
        cookie(res,'',0);
      }
    }
    return redirect(res);
  };
}
