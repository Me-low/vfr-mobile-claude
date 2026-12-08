package fr.vfr.pdfmap;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** Import d'un PDF de carte + rendu de tuiles Web Mercator upscalées nettes et VAC pleine résolution sans LOD. */
@CapacitorPlugin(name = "PdfMap")
public class PdfMapPlugin extends Plugin {
    private static class Doc { ParcelFileDescriptor pfd; PdfRenderer r; PdfRenderer.Page page; double W, H; int pages, cur = -1; }

    private final Map<String, Doc> docs = new HashMap<>();
    private final Object lock = new Object();

    private File mapDir(String id) { return new File(getContext().getFilesDir(), "maps/" + id); }
    private File tileDir(String id) { return new File(getContext().getCacheDir(), "tiles_uhd_v2/" + id); }
    private File vacDir(String id) { return new File(getContext().getCacheDir(), "vac_full_v2/" + id); }

    private void clearOldCaches(String id) {
        deleteRec(tileDir(id));
        deleteRec(vacDir(id));
        deleteRec(new File(getContext().getCacheDir(), "tiles_uhd/" + id));
        deleteRec(new File(getContext().getCacheDir(), "vac_full/" + id));
        deleteRec(new File(getContext().getCacheDir(), "tiles_hd/" + id));
    }

    private Doc open(String id) throws IOException {
        Doc d = docs.get(id);
        if (d != null) return d;
        d = new Doc();
        d.pfd = ParcelFileDescriptor.open(new File(mapDir(id), "map.pdf"), ParcelFileDescriptor.MODE_READ_ONLY);
        d.r = new PdfRenderer(d.pfd);
        d.pages = d.r.getPageCount();
        selectPage(d, 0);
        docs.put(id, d);
        return d;
    }

    /** PdfRenderer n'autorise qu'une page ouverte à la fois : on ferme l'ancienne avant d'ouvrir la nouvelle. */
    private void selectPage(Doc d, int idx) {
        idx = Math.max(0, Math.min(idx, d.pages - 1));
        if (d.cur == idx && d.page != null) return;
        if (d.page != null) d.page.close();
        d.page = d.r.openPage(idx);
        d.cur = idx;
        d.W = d.page.getWidth();
        d.H = d.page.getHeight();
    }

    private void closeDoc(String id) {
        Doc d = docs.remove(id);
        if (d == null) return;
        try { if (d.page != null) d.page.close(); d.r.close(); d.pfd.close(); } catch (Exception ignored) { }
    }

    private static void deleteRec(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteRec(k);
        f.delete();
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (i >= 0) return c.getString(i);
            }
        } catch (Exception ignored) { }
        return "carte";
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("pdf".equals(call.getString("type")) ? "application/pdf" : "*/*");
        startActivityForResult(call, i, "onPick");
    }

    @ActivityCallback
    private void onPick(PluginCall call, ActivityResult res) {
        if (call == null) return;
        if (res.getResultCode() != Activity.RESULT_OK || res.getData() == null || res.getData().getData() == null) {
            call.reject("annulé");
            return;
        }
        Uri uri = res.getData().getData();
        try {
            JSObject o = new JSObject();
            o.put("name", displayName(uri));
            if ("pdf".equals(call.getString("type"))) {
                String id = Long.toString(System.currentTimeMillis(), 36);
                File dir = mapDir(id);
                dir.mkdirs();
                try (InputStream in = getContext().getContentResolver().openInputStream(uri);
                     OutputStream out = new FileOutputStream(new File(dir, "map.pdf"))) {
                    byte[] b = new byte[65536];
                    int n;
                    while ((n = in.read(b)) > 0) out.write(b, 0, n);
                }
                Doc d;
                synchronized (lock) { d = open(id); }
                o.put("id", id);
                o.put("W", d.W);
                o.put("H", d.H);
            } else {
                try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    byte[] b = new byte[8192];
                    int n;
                    while ((n = in.read(b)) > 0) bo.write(b, 0, n);
                    if ("bin".equals(call.getString("type"))) o.put("b64", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));   // fichiers binaires (ZIP du SIA)
                    else o.put("text", bo.toString("UTF-8"));
                }
            }
            call.resolve(o);
        } catch (Exception e) {
            call.reject("Import impossible : " + e.getMessage());
        }
    }

    @PluginMethod
    public void preview(PluginCall call) {
        try {
            synchronized (lock) {
                Doc d = open(call.getString("id"));
                selectPage(d, call.getInt("page", 0));
                int maxPx = call.getInt("maxPx", 4800);
                double sc = maxPx / Math.max(d.W, d.H);
                int w = (int) Math.ceil(d.W * sc), h = (int) Math.ceil(d.H * sc);
                Bitmap bm = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                bm.eraseColor(Color.WHITE);
                Matrix m = new Matrix();
                m.setScale((float) sc, (float) sc);
                d.page.render(bm, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                bm.compress(Bitmap.CompressFormat.JPEG, 94, bo);
                bm.recycle();
                JSObject o = new JSObject();
                o.put("data", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));
                o.put("W", d.W);
                o.put("H", d.H);
                o.put("pages", d.pages);
                call.resolve(o);
            }
        } catch (Exception e) {
            call.reject("Aperçu impossible : " + e.getMessage());
        }
    }

    private JSObject data(byte[] bytes) {
        JSObject o = new JSObject();
        o.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
        return o;
    }

    private TileWarp buildWarp(JSObject mo, double W, double H) throws Exception {
        JSONArray a = mo.optJSONArray("a"), b = mo.optJSONArray("b"), inv = mo.optJSONArray("inv"), clip = mo.optJSONArray("clip");
        TileWarp w = new TileWarp(mo.optDouble("n", 0.7256), mo.optDouble("phi_ref", 46.5),
                a != null ? a.getDouble(0) : 1, a != null ? a.getDouble(1) : 0, b != null ? b.getDouble(0) : 0, b != null ? b.getDouble(1) : 0, W, H);
        if (inv != null) w.useAffine(new double[] { inv.getDouble(0), inv.getDouble(1), inv.getDouble(2), inv.getDouble(3), inv.getDouble(4), inv.getDouble(5) }, mo.optDouble("mpp", 1));
        if (clip != null) w.setClip(clip.getDouble(0), clip.getDouble(1), clip.getDouble(2), clip.getDouble(3));
        return w;
    }

    /** Rend la carte VAC complète en une seule image Web Mercator haute résolution (jusqu'à 4608 px, zéro LOD). */
    @PluginMethod
    public void vacImage(PluginCall call) {
        try {
            String id = call.getString("id");
            int pg = call.getInt("page", 0);
            int maxPx = Math.min(4608, Math.max(1024, call.getInt("maxPx", 4096)));
            File dir = vacDir(id);
            File imgFile = new File(dir, "p" + pg + ".webp");
            File metaFile = new File(dir, "p" + pg + ".json");
            if (imgFile.exists() && metaFile.exists()) {
                byte[] bytes = new byte[(int) imgFile.length()];
                try (FileInputStream in = new FileInputStream(imgFile)) { in.read(bytes); }
                byte[] mb = new byte[(int) metaFile.length()];
                try (FileInputStream in = new FileInputStream(metaFile)) { in.read(mb); }
                JSONObject jm = new JSONObject(new String(mb, StandardCharsets.UTF_8));
                JSONArray jb = jm.getJSONArray("bounds");
                JSArray outB = new JSArray();
                for (int i = 0; i < 4; i++) outB.put(jb.getDouble(i));
                JSObject o = data(bytes);
                o.put("bounds", outB);
                call.resolve(o);
                return;
            }
            JSObject mo = call.getObject("model");
            synchronized (lock) {
                Doc d = open(id);
                selectPage(d, pg);
                TileWarp w = buildWarp(mo, d.W, d.H);
                double[] bounds = w.clipGeoBounds();
                double myN = Math.log(Math.tan(Math.PI / 4 + Math.toRadians(bounds[3]) / 2));
                double myS = Math.log(Math.tan(Math.PI / 4 + Math.toRadians(bounds[1]) / 2));
                double ratio = (Math.toRadians(bounds[2] - bounds[0])) / Math.max(1e-12, myN - myS);

                byte[] bytes = null;
                int targetMax = maxPx;
                for (int attempt = 0; attempt < 2 && bytes == null; attempt++) {
                    try {
                        int outW, outH;
                        if (ratio >= 1.0) { outW = targetMax; outH = Math.max(64, (int) Math.round(targetMax / ratio)); }
                        else { outH = targetMax; outW = Math.max(64, (int) Math.round(targetMax * ratio)); }

                        double cw = Math.max(1, w.cx1 - w.cx0), ch = Math.max(1, w.cy1 - w.cy0);
                        double srcCap = targetMax + 512.0;
                        double sc = Math.min(18.0, Math.max(2.0, (targetMax * 1.15) / Math.max(cw, ch)));
                        if (Math.max(cw, ch) * sc > srcCap) sc = srcCap / Math.max(cw, ch);
                        int bw = Math.max(1, (int) Math.ceil(cw * sc)), bh = Math.max(1, (int) Math.ceil(ch * sc));

                        Bitmap src = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
                        src.eraseColor(Color.WHITE);
                        Matrix m = new Matrix();
                        m.setScale((float) sc, (float) sc);
                        m.postTranslate((float) (-w.cx0 * sc), (float) (-w.cy0 * sc));
                        d.page.render(src, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                        int[] px = new int[bw * bh];
                        src.getPixels(px, 0, bw, 0, 0, bw, bh);
                        src.recycle();

                        int[] out = w.warpFullImage(px, bw, bh, sc, bounds, outW, outH);
                        Bitmap tb = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888);
                        tb.setPixels(out, 0, outW, 0, 0, outW, outH);
                        ByteArrayOutputStream bo = new ByteArrayOutputStream();
                        tb.compress(Bitmap.CompressFormat.WEBP, 90, bo);
                        tb.recycle();
                        bytes = bo.toByteArray();
                    } catch (OutOfMemoryError oom) {
                        System.gc();
                        targetMax = 2600;
                    }
                }
                if (bytes == null) { call.reject("Mémoire insuffisante pour la VAC"); return; }

                dir.mkdirs();
                try (FileOutputStream fo = new FileOutputStream(imgFile)) { fo.write(bytes); }
                JSONObject jm = new JSONObject();
                JSONArray jb = new JSONArray();
                JSArray outB = new JSArray();
                for (double v : bounds) { jb.put(v); outB.put(v); }
                jm.put("bounds", jb);
                try (FileOutputStream fo = new FileOutputStream(metaFile)) { fo.write(jm.toString().getBytes(StandardCharsets.UTF_8)); }

                JSObject o = data(bytes);
                o.put("bounds", outB);
                call.resolve(o);
            }
        } catch (Exception e) {
            call.reject("Image VAC impossible : " + e.getMessage());
        }
    }

    private static final java.util.concurrent.ExecutorService TILE_POOL = java.util.concurrent.Executors.newFixedThreadPool(3);

    @PluginMethod
    public void tile(PluginCall call) {
        TILE_POOL.execute(() -> tileWork(call));   // le fil des plugins reste libre : une tuile déjà en cache n'attend plus un rendu en cours
    }

    private void tileWork(PluginCall call) {
        try {
            String id = call.getString("id");
            int z = call.getInt("z"), x = call.getInt("x"), y = call.getInt("y");
            int pg = call.getInt("page", 0);
            File f = new File(tileDir(id), "p" + pg + "/" + z + "/" + x + "/" + y + ".webp");
            if (f.exists()) {
                byte[] bytes = new byte[(int) f.length()];
                try (FileInputStream in = new FileInputStream(f)) { in.read(bytes); }
                call.resolve(data(bytes));
                return;
            }
            JSObject mo = call.getObject("model");
            synchronized (lock) {
                Doc d = open(id);
                selectPage(d, pg);
                TileWarp w = buildWarp(mo, d.W, d.H);
                if (!w.mesh(z, x, y)) { call.resolve(new JSObject()); return; }   // tuile hors carte
                double sc = w.regionScale(z);
                int bw = Math.max(1, (int) Math.ceil((w.x1 - w.x0) * sc)), bh = Math.max(1, (int) Math.ceil((w.y1 - w.y0) * sc));
                Bitmap src = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
                src.eraseColor(Color.WHITE);
                Matrix m = new Matrix();
                m.setScale((float) sc, (float) sc);
                m.postTranslate((float) (-w.x0 * sc), (float) (-w.y0 * sc));
                d.page.render(src, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                int[] px = new int[bw * bh];
                src.getPixels(px, 0, bw, 0, 0, bw, bh);
                src.recycle();
                int[] out = w.warp(px, bw, bh, sc);
                Bitmap tb = Bitmap.createBitmap(TileWarp.TS, TileWarp.TS, Bitmap.Config.ARGB_8888);
                tb.setPixels(out, 0, TileWarp.TS, 0, 0, TileWarp.TS, TileWarp.TS);
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                tb.compress(Bitmap.CompressFormat.WEBP, 94, bo);
                tb.recycle();
                byte[] bytes = bo.toByteArray();
                f.getParentFile().mkdirs();
                try (FileOutputStream fo = new FileOutputStream(f)) { fo.write(bytes); }
                call.resolve(data(bytes));
            }
        } catch (Throwable e) {   // y compris OutOfMemoryError : la requête doit toujours recevoir une réponse
            call.reject("Tuile impossible : " + e.getMessage());
        }
    }

    /** Télécharge un PDF (essaie plusieurs adresses), le garde sur le téléphone et l'ouvre. Hors ligne : réutilise la copie locale. */
    @PluginMethod
    public void download(PluginCall call) {
        try {
            String id = call.getString("id");
            File dir = mapDir(id), pdf = new File(dir, "map.pdf");
            boolean cached = pdf.exists() && pdf.length() > 2000;
            String used = "";
            if (!cached) {
                JSArray urls = call.getArray("urls");
                if (urls == null || urls.length() == 0) { call.reject("urls manquant"); return; }
                StringBuilder tried = new StringBuilder();
                byte[] data = null;
                for (int i = 0; i < urls.length() && data == null; i++) {
                    String u = urls.getString(i);
                    try {
                        for (int hop = 0; hop < 5; hop++) {
                            HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
                            c.setInstanceFollowRedirects(false);
                            c.setConnectTimeout(12000);
                            c.setReadTimeout(25000);
                            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36");
                            int st = c.getResponseCode();
                            if (st >= 300 && st < 400 && c.getHeaderField("Location") != null) { u = new URL(new URL(u), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
                            if (st != 200) { tried.append(st).append(' '); c.disconnect(); break; }
                            ByteArrayOutputStream bo = new ByteArrayOutputStream();
                            try (InputStream in = c.getInputStream()) { byte[] b = new byte[32768]; int n; while ((n = in.read(b)) > 0) bo.write(b, 0, n); }
                            c.disconnect();
                            byte[] bytes = bo.toByteArray();
                            if (bytes.length > 2000 && bytes[0] == '%' && bytes[1] == 'P' && bytes[2] == 'D' && bytes[3] == 'F') { data = bytes; used = urls.getString(i); }
                            else tried.append("pas-un-pdf ");
                            break;
                        }
                    } catch (Exception e) { tried.append("erreur-réseau "); }
                }
                if (data == null) { call.reject("Téléchargement impossible (" + tried.toString().trim() + ")"); return; }
                dir.mkdirs();
                File tmp = new File(dir, "map.pdf.tmp");
                try (FileOutputStream fo = new FileOutputStream(tmp)) { fo.write(data); }
                if (!tmp.renameTo(pdf)) { call.reject("Écriture du PDF impossible"); return; }
                clearOldCaches(id);
            }
            Doc d;
            synchronized (lock) { closeDoc(id); d = open(id); }
            JSObject o = new JSObject();
            o.put("id", id);
            o.put("cached", cached);
            o.put("url", used);
            o.put("pages", d.pages);
            o.put("W", d.W);
            o.put("H", d.H);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("Téléchargement : " + e.getMessage());
        }
    }

    /** Contenu du PDF (base64) : lu côté JavaScript pour repérer les graduations de la carte. */
    @PluginMethod
    public void read(PluginCall call) {
        try {
            File f = new File(mapDir(call.getString("id")), "map.pdf");
            byte[] bytes = new byte[(int) f.length()];
            try (FileInputStream in = new FileInputStream(f)) {
                int off = 0;
                while (off < bytes.length) { int n = in.read(bytes, off, bytes.length - off); if (n <= 0) break; off += n; }
            }
            call.resolve(data(bytes));
        } catch (Exception e) {
            call.reject("Lecture impossible : " + e.getMessage());
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        String id = call.getString("id");
        clearOldCaches(id);
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id");
        synchronized (lock) { closeDoc(id); }
        deleteRec(mapDir(id));
        clearOldCaches(id);
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (lock) {
            for (String id : new ArrayList<>(docs.keySet())) closeDoc(id);
        }
    }
}
