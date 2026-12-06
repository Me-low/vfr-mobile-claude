package fr.vfr.insets;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONArray;

/** Renvoie les marges d'écran, gère les barres système, les couleurs Material You et les mises à jour OTA de www/. */
@CapacitorPlugin(name = "Insets")
public class InsetsPlugin extends Plugin {
    private static final String PREFS = "vfr_ota_prefs";
    private static final String KEY_BUNDLE = "active_bundle";
    private static final String KEY_INSTALLED = "apk_installed";

    private File otaRoot() {
        return new File(getContext().getFilesDir(), "ota_www");
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static void deleteRec(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteRec(k);
        f.delete();
    }

    @Override
    public void load() {
        final Activity a = getActivity();
        a.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 28) {   // utiliser aussi la zone de l'encoche
                WindowManager.LayoutParams lp = a.getWindow().getAttributes();
                lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                a.getWindow().setAttributes(lp);
            }
            // Nouvel APK installé : son interface embarquée est plus récente que l'ancien bundle OTA, on repart de zéro
            try {
                PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
                if (prefs().getLong(KEY_INSTALLED, 0L) != pi.lastUpdateTime) {
                    prefs().edit().remove(KEY_BUNDLE).putLong(KEY_INSTALLED, pi.lastUpdateTime).apply();
                    deleteRec(otaRoot());
                }
            } catch (Exception ignored) { }
            // Si une mise à jour OTA valide est installée, bascule la WebView dessus dès le démarrage
            String ver = prefs().getString(KEY_BUNDLE, null);
            if (ver != null) {
                File dir = new File(otaRoot(), ver);
                if (new File(dir, "index.html").exists()) {
                    try {
                        getBridge().setServerBasePath(dir.getAbsolutePath());
                    } catch (Exception ignored) { }
                } else {
                    prefs().edit().remove(KEY_BUNDLE).apply();
                }
            }
        });
    }

    @PluginMethod
    public void otaInfo(PluginCall call) {
        JSObject o = new JSObject();
        String ver = prefs().getString(KEY_BUNDLE, "");
        o.put("version", ver);
        o.put("active", !ver.isEmpty() && new File(new File(otaRoot(), ver), "index.html").exists());
        call.resolve(o);
    }

    /** Télécharge les fichiers modifiés d'une nouvelle version depuis GitHub Pages et active le nouveau bundle. */
    @PluginMethod
    public void otaUpdate(PluginCall call) {
        getBridge().execute(() -> {
            try {
                String baseUrl = call.getString("baseUrl");
                String version = call.getString("version");
                JSONArray files = call.getArray("files");
                if (baseUrl == null || version == null || files == null) {
                    call.reject("Paramètres OTA manquants");
                    return;
                }
                if (!baseUrl.endsWith("/")) baseUrl += "/";
                File dest = new File(otaRoot(), version);
                deleteRec(dest);
                dest.mkdirs();

                String curVer = prefs().getString(KEY_BUNDLE, "");
                File curDir = curVer.isEmpty() ? null : new File(otaRoot(), curVer);

                for (int i = 0; i < files.length(); i++) {
                    JSObject item = JSObject.fromJSONObject(files.getJSONObject(i));
                    String rel = item.getString("path");
                    boolean changed = item.optBoolean("changed", true);
                    if (rel == null || rel.contains("..")) continue;

                    File outFile = new File(dest, rel);
                    outFile.getParentFile().mkdirs();

                    // Si le fichier n'a pas changé et existe déjà dans le bundle précédent, on le copie localement
                    File prevFile = (curDir != null && !changed) ? new File(curDir, rel) : null;
                    if (prevFile != null && prevFile.exists()) {
                        try (InputStream in = new FileInputStream(prevFile);
                             OutputStream out = new FileOutputStream(outFile)) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        }
                        continue;
                    }

                    // Sinon on le télécharge depuis GitHub Pages
                    HttpURLConnection c = (HttpURLConnection) new URL(baseUrl + rel + "?v=" + version).openConnection();
                    c.setConnectTimeout(10000);
                    c.setReadTimeout(20000);
                    int code = c.getResponseCode();
                    if (code != 200) {
                        c.disconnect();
                        deleteRec(dest);
                        call.reject("HTTP " + code + " sur " + rel);
                        return;
                    }
                    try (InputStream in = c.getInputStream();
                         OutputStream out = new FileOutputStream(outFile)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    }
                    c.disconnect();
                }

                if (!new File(dest, "index.html").exists()) {
                    deleteRec(dest);
                    call.reject("index.html manquant dans le bundle OTA");
                    return;
                }

                prefs().edit().putString(KEY_BUNDLE, version).apply();
                // Nettoie les anciens bundles
                File[] oldDirs = otaRoot().listFiles();
                if (oldDirs != null) {
                    for (File d : oldDirs) {
                        if (!d.getName().equals(version)) deleteRec(d);
                    }
                }

                final String absPath = dest.getAbsolutePath();
                getActivity().runOnUiThread(() -> {
                    try {
                        getBridge().setServerBasePath(absPath);
                        call.resolve();
                    } catch (Exception e) {
                        call.reject("Bascule WebView : " + e.getMessage());
                    }
                });
            } catch (Exception e) {
                call.reject("Erreur OTA : " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void otaReset(PluginCall call) {
        prefs().edit().remove(KEY_BUNDLE).apply();
        deleteRec(otaRoot());
        call.resolve();
    }

    @PluginMethod
    public void get(final PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                View decor = getActivity().getWindow().getDecorView();
                View wv = getBridge().getWebView();
                WindowInsetsCompat wi = ViewCompat.getRootWindowInsets(decor);
                Insets ins = wi == null ? Insets.NONE
                        : wi.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                int[] l = new int[2], d = new int[2];
                wv.getLocationOnScreen(l);
                decor.getLocationOnScreen(d);
                float den = getContext().getResources().getDisplayMetrics().density;
                int top = Math.max(0, ins.top - (l[1] - d[1]));
                int left = Math.max(0, ins.left - (l[0] - d[0]));
                int right = Math.max(0, ins.right - ((d[0] + decor.getWidth()) - (l[0] + wv.getWidth())));
                int bottom = Math.max(0, ins.bottom - ((d[1] + decor.getHeight()) - (l[1] + wv.getHeight())));
                JSObject o = new JSObject();
                o.put("top", top / den);
                o.put("right", right / den);
                o.put("bottom", bottom / den);
                o.put("left", left / den);
                call.resolve(o);
            } catch (Exception e) {
                call.reject("Insets : " + e.getMessage());
            }
        });
    }

    /** Couleurs dynamiques Material You (Android 12+) : palettes système accent1/2/3 et neutral1/2. */
    @PluginMethod
    public void palette(PluginCall call) {
        JSObject o = new JSObject();
        if (Build.VERSION.SDK_INT >= 31) {
            Context c = getContext();
            String[] pals = {"accent1", "accent2", "accent3", "neutral1", "neutral2"};
            int[] tones = {0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000};
            for (String p : pals) {
                for (int t : tones) {
                    int id = c.getResources().getIdentifier("system_" + p + "_" + t, "color", "android");
                    if (id != 0) o.put(p + "_" + t, String.format("#%06X", 0xFFFFFF & c.getColor(id)));
                }
            }
        }
        call.resolve(o);
    }

    /** Couleur et icônes (claires/sombres) de la barre d'état et de la barre de navigation. */
    @PluginMethod
    public void bars(final PluginCall call) {
        final boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", true));
        final String st = call.getString("status", "#000000"), nv = call.getString("nav", "#000000");
        getActivity().runOnUiThread(() -> {
            try {
                Window w = getActivity().getWindow();
                WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
                c.setAppearanceLightStatusBars(!dark);
                c.setAppearanceLightNavigationBars(!dark);
                if (Build.VERSION.SDK_INT < 35) {
                    w.setStatusBarColor(Color.parseColor(st));
                    w.setNavigationBarColor(Color.parseColor(nv));
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Barres : " + e.getMessage());
            }
        });
    }

    /** Diagnostic : la permission de position est-elle déclarée dans l'APK, et accordée ? */
    @PluginMethod
    public void perms(PluginCall call) {
        try {
            Context c = getContext();
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), PackageManager.GET_PERMISSIONS);
            boolean declared = false;
            if (pi.requestedPermissions != null) {
                for (String p : pi.requestedPermissions) if ("android.permission.ACCESS_FINE_LOCATION".equals(p)) declared = true;
            }
            boolean granted = c.checkSelfPermission("android.permission.ACCESS_FINE_LOCATION") == PackageManager.PERMISSION_GRANTED;
            JSObject o = new JSObject();
            o.put("declared", declared);
            o.put("granted", granted);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("Permissions : " + e.getMessage());
        }
    }
}
