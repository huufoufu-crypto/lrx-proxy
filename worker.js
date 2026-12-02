export default {
  async fetch(request) {
    const u = new URL(request.url);
    const target = "https://vidcloud.eu.org" + u.pathname + u.search;

    const h = new Headers(request.headers);
    h.set("Host", "vidcloud.eu.org");
    h.set("Origin", "https://vidcloud.eu.org");
    h.set("Referer", "https://vidcloud.eu.org/");
    
    // Cloudflare ke apne headers hata rahe hain taaki origin confuse na ho
    ["cf-connecting-ip","cf-ipcountry","cf-ray","cf-visitor",
     "x-forwarded-proto","x-real-ip","x-forwarded-for"
    ].forEach(k => h.delete(k));

    let resp;
    try {
      resp = await fetch(target, {
        method: request.method,
        headers: h,
        body: ["GET","HEAD"].includes(request.method) ? undefined : request.body,
        redirect: "manual",
      });
    } catch (e) {
      return new Response("upstream fail: " + e.message, { status: 502 });
    }

    // Redirects ko proxy ke andar hi rakhne ke liye
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("Location");
      if (loc) {
        const newLoc = loc.includes("vidcloud.eu.org")
          ? loc.replace(/https?:\/\/vidcloud\.eu\.org/g, "")
          : loc;
        return new Response(null, {
          status: resp.status,
          headers: { "Location": newLoc, "Access-Control-Allow-Origin": "*" },
        });
      }
    }

    // Headers clean karo — XFO aur CSP (iframe block) hatao
    const nh = new Headers();
    for (const [k, v] of resp.headers) {
      const lk = k.toLowerCase();
      if (lk === "x-frame-options") continue;
      if (lk === "content-security-policy") continue;
      if (lk === "content-security-policy-report-only") continue;
      if (lk === "set-cookie") continue;
      nh.set(k, v);
    }
    nh.set("Access-Control-Allow-Origin", "*");

    const ct = (resp.headers.get("content-type") || "").toLowerCase();

    // Agar HTML page hai, toh frame-buster JS ko kill karo
    if (ct.includes("text/html")) {
      let text = await resp.text();

      const inject =
        `<style>html,body{display:block!important;visibility:visible!important;opacity:1!important}</style>` +
        `<script>(function(){try{` +
        `var def=function(n){try{Object.defineProperty(window,n,{get:function(){return window},configurable:true})}catch(e){}};` +
        `def("top");def("parent");def("self");` +
        `}catch(e){}})();</script>`;

      if (/<head[^>]*>/i.test(text)) {
        text = text.replace(/<head([^>]*)>/i, `<head$1>${inject}`);
      } else if (/<html[^>]*>/i.test(text)) {
        text = text.replace(/<html([^>]*)>/i, `<html$1>${inject}`);
      } else {
        text = inject + text;
      }
      return new Response(text, { status: resp.status, headers: nh });
    }

    // Videos, images, CSS, JS sab direct pass ho jayenge
    return new Response(resp.body, { status: resp.status, headers: nh });
  },
};
