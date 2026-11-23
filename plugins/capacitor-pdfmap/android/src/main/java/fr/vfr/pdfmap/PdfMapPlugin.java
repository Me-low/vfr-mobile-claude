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
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;

/** Import d'un PDF de carte + rendu de tuiles Web Mercator à la demande, avec cache disque. */
@CapacitorPlugin(name = "PdfMap")
public class PdfMapPlugin extends Plugin {
    private static class Doc { ParcelFileDescriptor pfd; PdfRenderer r; PdfRenderer.Page page; double W, H; }

    private final Map<String, Doc> docs = new HashMap<>();
    private final Object lock = new Object();

    private File mapDir(String id) { return new File(getContext().getFilesDir(), "maps/" + id); }
    private File tileDir(String id) { return new File(getContext().getCacheDir(), "tiles/" + id); }

    private Doc open(String id) throws IOException {
        Doc d = docs.get(id);
        if (d != null) return d;
        d = new Doc();
        d.pfd = ParcelFileDescriptor.open(new File(mapDir(id), "map.pdf"), ParcelFileDescriptor.MODE_READ_ONLY);
        d.r = new PdfRenderer(d.pfd);
        d.page = d.r.openPage(0);
        d.W = d.page.getWidth();
        d.H = d.page.getHeight();
        docs.put(id, d);
        return d;
    }

    private void closeDoc(String id) {
        Doc d = docs.remove(id);
        if (d == null) return;
        try { d.page.close(); d.r.close(); d.pfd.close(); } catch (Exception ignored) { }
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
                    o.put("text", bo.toString("UTF-8"));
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
                int maxPx = call.getInt("maxPx", 2600);
                double sc = maxPx / Math.max(d.W, d.H);
                int w = (int) Math.ceil(d.W * sc), h = (int) Math.ceil(d.H * sc);
                Bitmap bm = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                bm.eraseColor(Color.WHITE);
                Matrix m = new Matrix();
                m.setScale((float) sc, (float) sc);
                d.page.render(bm, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                bm.compress(Bitmap.CompressFormat.JPEG, 88, bo);
                bm.recycle();
                JSObject o = new JSObject();
                o.put("data", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));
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

    @PluginMethod
    public void tile(PluginCall call) {
        try {
            String id = call.getString("id");
            int z = call.getInt("z"), x = call.getInt("x"), y = call.getInt("y");
            File f = new File(tileDir(id), z + "/" + x + "/" + y + ".webp");
            if (f.exists()) {
                byte[] bytes = new byte[(int) f.length()];
                try (FileInputStream in = new FileInputStream(f)) { in.read(bytes); }
                call.resolve(data(bytes));
                return;
            }
            JSObject mo = call.getObject("model");
            JSONArray a = mo.getJSONArray("a"), b = mo.getJSONArray("b");
            synchronized (lock) {
                Doc d = open(id);
                TileWarp w = new TileWarp(mo.getDouble("n"), mo.getDouble("phi_ref"),
                        a.getDouble(0), a.getDouble(1), b.getDouble(0), b.getDouble(1), d.W, d.H);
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
                tb.compress(Bitmap.CompressFormat.WEBP, 82, bo);
                tb.recycle();
                byte[] bytes = bo.toByteArray();
                f.getParentFile().mkdirs();
                try (FileOutputStream fo = new FileOutputStream(f)) { fo.write(bytes); }
                call.resolve(data(bytes));
            }
        } catch (Exception e) {
            call.reject("Tuile impossible : " + e.getMessage());
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        deleteRec(tileDir(call.getString("id")));
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id");
        synchronized (lock) { closeDoc(id); }
        deleteRec(mapDir(id));
        deleteRec(tileDir(id));
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (lock) {
            for (String id : new ArrayList<>(docs.keySet())) closeDoc(id);
        }
    }
}
