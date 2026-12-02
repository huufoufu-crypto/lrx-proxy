export default {
  async fetch(request) {
    const url = new URL(request.url);
    const TARGET_HOST = "vidcloud.eu.org";

    // Agar request /proxy par aa rahi hai (Media/Video chunks ke liye)
    if (url.pathname === "/proxy") {
      const targetUrl = url.searchParams.get("url");
      if (!targetUrl) return new Response("Missing URL", { status: 400 });

      try {
        const proxyRes = await fetch(targetUrl, {
          headers: {
            "Referer": "https://" + TARGET_HOST + "/",
            "Origin": "https://" + TARGET_HOST,
            "User-Agent": request.headers.get("User-Agent"),
          }
        });

        const newHeaders = new Headers(proxyRes.headers);
        newHeaders.set("Access-Control-Allow-Origin", "*");
        newHeaders.delete("x-frame-options");
        newHeaders.delete("content-security-policy");

        const ct = (proxyRes.headers.get("content-type") || "").toLowerCase();
        
        // Agar m3u8 file (HLS Playlist) hai, toh uske andar ke video chunks ke links ko bhi proxy karo
        if (targetUrl.includes(".m3u8") || ct.includes("mpegurl")) {
          let text = await proxyRes.text();
          const baseUrl = new URL(targetUrl);
          
          text = text.split('\n').map(line => {
            line = line.trim();
            if (line && !line.startsWith('#')) {
              try {
                // Relative links ko absolute banao
                const absoluteUrl = new URL(line, baseUrl).href;
                return `${url.origin}/proxy?url=${encodeURIComponent(absoluteUrl)}`;
              } catch (e) {
                return line;
              }
            }
            return line;
          }).join('\n');
          
          return new Response(text, { status: proxyRes.status, headers: newHeaders });
        }

        // Baaki chunks (.ts) direct pass kar do
        return new Response(proxyRes.body, { status: proxyRes.status, headers: newHeaders });

      } catch (e) {
        return new Response("Proxy Media Error: " + e.message, { status: 502 });
      }
    }

    // Neeche ka code main website aur API ke liye hai
    const targetUrl = "https://" + TARGET_HOST + url.pathname + url.search;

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

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("Location");
      if (location) {
        const newLocation = location.replace(new RegExp("https?://" + TARGET_HOST, "g"), "");
        return new Response(null, { status: response.status, headers: { "Location": newLocation } });
      }
    }

    const newHeaders = new Headers();
    for (const [key, value] of response.headers) {
      const k = key.toLowerCase();
      if (["x-frame-options", "content-security-policy", "content-security-policy-report-only", "set-cookie"].includes(k)) continue;
      newHeaders.set(key, value);
    }
    
    newHeaders.set("Access-Control-Allow-Origin", "*");
    newHeaders.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    newHeaders.set("Access-Control-Allow-Headers", "*");

    const contentType = response.headers.get("content-type") || "";

    if (contentType.includes("text/html")) {
      let html = await response.text();
      
      // Original host ko local path se replace karo
      html = html.replace(/https?:\/\/vidcloud\.eu\.org/g, "");

      // Ultimate Injection: Har media request ko /proxy par bhej do
      const inject = `
        <meta name="referrer" content="no-referrer">
        <script>
          (function(){
            try {
              var def = function(n) { try { Object.defineProperty(window, n, { get: function(){ return window; }, configurable: true }); } catch(e){} };
              def("top"); def("parent"); def("self");
            } catch(e){}

            const HOST = "${TARGET_HOST}";
            const PROXY = window.location.origin + "/proxy?url=";
            
            // URL ko proxy format mein badalne ka function
            function fixUrl(u) {
              if (!u || typeof u !== 'string') return u;
              if (u.startsWith('blob:') || u.startsWith('data:')) return u;
              if (u.includes(window.location.origin)) return u;
              
              // Agar original host ka link hai, toh relative banao
              if (u.includes(HOST)) return u.replace(new RegExp("https?://" + HOST, 'g'), "");
              
              // Agar koi bahar ka link hai (jaise CDN), toh proxy mein daalo
              if (u.startsWith('http')) return PROXY + encodeURIComponent(u);
              return u;
            }

            const originalFetch = window.fetch;
            window.fetch = function(input, init) {
              if (typeof input === "string") input = fixUrl(input);
              else if (input instanceof Request) input = new Request(fixUrl(input.url), input);
              return originalFetch.apply(this, [input, init]);
            };

            const originalOpen = XMLHttpRequest.prototype.open;
            XMLHttpRequest.prototype.open = function(method, url, ...args) {
              return originalOpen.call(this, method, fixUrl(url), ...args);
            };
            
            // Video aur Source tags ko pakad kar URL change karo
            const observer = new MutationObserver(function(mutations) {
              mutations.forEach(function(mutation) {
                if (mutation.type === 'attributes' && (mutation.attributeName === 'src' || mutation.attributeName === 'href')) {
                  const el = mutation.target;
                  const val = el.getAttribute(mutation.attributeName);
                  if (val && !val.includes('/proxy?url=') && val.startsWith('http')) {
                    el.setAttribute(mutation.attributeName, fixUrl(val));
                  }
                }
              });
            });
            observer.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['src', 'href'] });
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

    return new Response(response.body, { status: response.status, headers: newHeaders });
  },
};
