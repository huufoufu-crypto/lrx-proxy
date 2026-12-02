export default {
  async fetch(request) {
    const url = new URL(request.url);
    const TARGET_HOST = "vidcloud.eu.org";
    
    // Asli website ka URL banao
    const targetUrl = "https://" + TARGET_HOST + url.pathname + url.search;

    // Headers set karo taaki asli site ko lage normal user hai
    const headers = new Headers(request.headers);
    headers.set("Host", TARGET_HOST);
    headers.set("Origin", "https://" + TARGET_HOST);
    headers.set("Referer", "https://" + TARGET_HOST + "/");
    
    ["cf-connecting-ip","cf-ipcountry","cf-ray","cf-visitor",
     "x-forwarded-proto","x-real-ip","x-forwarded-for"
    ].forEach(k => headers.delete(k));

    let response;
    try {
      response = await fetch(targetUrl, {
        method: request.method,
        headers: headers,
        body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
        redirect: "manual",
      });
    } catch (e) {
      return new Response("Proxy Error: " + e.message, { status: 502 });
    }

    // Redirects ko apne domain pe hi rakho
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("Location");
      if (location) {
        const newLocation = location.replace(new RegExp("https?://" + TARGET_HOST, "g"), "");
        return new Response(null, { status: response.status, headers: { "Location": newLocation } });
      }
    }

    // Headers clean karo
    const newHeaders = new Headers();
    for (const [key, value] of response.headers) {
      const k = key.toLowerCase();
      if (["x-frame-options", "content-security-policy", "content-security-policy-report-only", "set-cookie"].includes(k)) continue;
      newHeaders.set(key, value);
    }
    
    // CORS allow karo
    newHeaders.set("Access-Control-Allow-Origin", "*");
    newHeaders.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    newHeaders.set("Access-Control-Allow-Headers", "*");

    const contentType = response.headers.get("content-type") || "";

    // Agar HTML page hai
    if (contentType.includes("text/html")) {
      let html = await response.text();
      
      // 1. Original website ke links ko apne domain se replace karo (taaki images/links sahi aayen)
      html = html.replace(/https?:\/\/vidcloud\.eu\.org/g, "");

      // 2. Inject script: Frame-buster kill + API Masking (Fetch aur XHR ko pakadna)
      const inject = `
        <script>
          (function(){
            try {
              var def = function(n) { try { Object.defineProperty(window, n, { get: function(){ return window; }, configurable: true }); } catch(e){} };
              def("top"); def("parent"); def("self");
            } catch(e){}

            const ORIGIN = "https://${TARGET_HOST}";
            
            // 1. Fetch override (API calls ke liye)
            const originalFetch = window.fetch;
            window.fetch = function(input, init) {
              if (typeof input === "string" && input.includes(ORIGIN)) {
                input = input.replace(ORIGIN, window.location.origin);
              } else if (input instanceof Request && input.url.includes(ORIGIN)) {
                input = new Request(input.url.replace(ORIGIN, window.location.origin), input);
              }
              return originalFetch.apply(this, arguments);
            };

            // 2. XHR override (Purane API calls ke liye)
            const originalOpen = XMLHttpRequest.prototype.open;
            XMLHttpRequest.prototype.open = function(method, url, ...args) {
              if (typeof url === "string" && url.includes(ORIGIN)) {
                url = url.replace(ORIGIN, window.location.origin);
              }
              return originalOpen.call(this, method, url, ...args);
            };
          })();
        </script>
      `;

      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head([^>]*)>/i, `<head$1>${inject}`);
      } else {
        html = inject + html;
      }
      
      return new Response(html, { status: response.status, headers: newHeaders });
    }

    // Baaki cheezein (images, JS, API responses) direct pass kar do
    return new Response(response.body, { status: response.status, headers: newHeaders });
  },
};
