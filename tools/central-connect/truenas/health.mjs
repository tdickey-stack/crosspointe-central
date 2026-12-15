import {get} from 'node:http';
const timeout=setTimeout(()=>process.exit(1),3000);
get(process.env.CONNECT_ADMIN==='paired' ? 'http://127.0.0.1:43886/healthz' : 'http://127.0.0.1:43881/healthz',res=>{
  clearTimeout(timeout);
  res.resume();
  process.exitCode=res.statusCode===200 ? 0 : 1;
}).on('error',()=>process.exit(1));
