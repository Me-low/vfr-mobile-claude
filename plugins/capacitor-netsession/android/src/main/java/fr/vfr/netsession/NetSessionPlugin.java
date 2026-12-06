package fr.vfr.netsession;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** Enchaîne plusieurs requêtes HTTP en conservant les cookies (ex. SOFIA : page du formulaire puis envoi), sans dépendre du WebView. */
@CapacitorPlugin(name = "NetSession")
public class NetSessionPlugin extends Plugin {

    @PluginMethod
    public void run(PluginCall call) {
        try {
            JSArray steps = call.getArray("steps");
            if (steps == null) { call.reject("steps manquant"); return; }
            Map<String, String> jar = new LinkedHashMap<>();
            int status = 0;
            String body = "";
            for (int i = 0; i < steps.length(); i++) {
                JSONObject s = steps.getJSONObject(i);
                HttpURLConnection c = (HttpURLConnection) new URL(s.getString("url")).openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(s.optInt("timeout", 60) * 1000);
                c.setRequestMethod(s.optString("method", "GET"));
                c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36");
                JSONObject hd = s.optJSONObject("headers");
                if (hd != null) {
                    Iterator<String> it = hd.keys();
                    while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, hd.getString(k)); }
                }
                if (!jar.isEmpty()) {
                    StringBuilder ck = new StringBuilder();
                    for (Map.Entry<String, String> e : jar.entrySet()) {
                        if (ck.length() > 0) ck.append("; ");
                        ck.append(e.getKey()).append("=").append(e.getValue());
                    }
                    c.setRequestProperty("Cookie", ck.toString());
                }
                JSONArray form = s.optJSONArray("form");
                if (form != null) {
                    StringBuilder fb = new StringBuilder();
                    for (int j = 0; j < form.length(); j++) {
                        JSONArray kv = form.getJSONArray(j);
                        if (fb.length() > 0) fb.append("&");
                        fb.append(URLEncoder.encode(kv.getString(0), "UTF-8")).append("=").append(URLEncoder.encode(kv.getString(1), "UTF-8"));
                    }
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
                    try (OutputStream os = c.getOutputStream()) { os.write(fb.toString().getBytes("UTF-8")); }
                }
                status = c.getResponseCode();
                for (Map.Entry<String, List<String>> he : c.getHeaderFields().entrySet()) {
                    if (he.getKey() == null || !"set-cookie".equalsIgnoreCase(he.getKey()) || he.getValue() == null) continue;
                    for (String ck : he.getValue()) {
                        String kv = ck.split(";", 2)[0];
                        int eq = kv.indexOf('=');
                        if (eq > 0) jar.put(kv.substring(0, eq).trim(), kv.substring(eq + 1).trim());
                    }
                }
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                if (in != null) {
                    byte[] b = new byte[16384];
                    int n;
                    while ((n = in.read(b)) > 0) bo.write(b, 0, n);
                    in.close();
                }
                body = bo.toString("UTF-8");
                c.disconnect();
            }
            JSObject o = new JSObject();
            o.put("status", status);
            o.put("body", body);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("Réseau : " + e.getMessage());
        }
    }
}
