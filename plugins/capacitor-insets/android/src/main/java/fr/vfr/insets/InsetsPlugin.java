package fr.vfr.insets;

import android.app.Activity;
import android.content.Context;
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

/** Renvoie, en px CSS, la part de l'écran (barres système, encoche, barre de gestes) qui recouvre réellement la WebView. */
@CapacitorPlugin(name = "Insets")
public class InsetsPlugin extends Plugin {
    @Override
    public void load() {
        final Activity a = getActivity();
        a.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 28) {   // utiliser aussi la zone de l'encoche
                WindowManager.LayoutParams lp = a.getWindow().getAttributes();
                lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                a.getWindow().setAttributes(lp);
            }
        });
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
