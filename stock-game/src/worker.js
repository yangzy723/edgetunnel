// Local preview only. Production /stock routes are included by eat/build.py in the existing Pages app.
import { stockAPI } from './api.js';
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname.startsWith('/stock/api/'))return stockAPI(request,env);
    if(url.pathname==='/'||url.pathname==='/stock')return Response.redirect(new URL('/stock/',url).href,302);
    if(url.pathname.startsWith('/stock/')){url.pathname=url.pathname.slice('/stock'.length);return env.ASSETS.fetch(new Request(url,request));}
    return new Response('Not found',{status:404});
  }
};
