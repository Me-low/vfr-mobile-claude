package fr.vfr.baro;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Baro")
public class BaroPlugin extends Plugin implements SensorEventListener {
    private SensorManager sm;

    @PluginMethod
    public void start(PluginCall call) {
        sm = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        Sensor s = sm.getDefaultSensor(Sensor.TYPE_PRESSURE);
        if (s == null) { call.reject("Pas de barometre sur ce telephone"); return; }
        sm.registerListener(this, s, SensorManager.SENSOR_DELAY_NORMAL);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (sm != null) sm.unregisterListener(this);
        call.resolve();
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        JSObject o = new JSObject();
        o.put("hpa", (double) e.values[0]);
        notifyListeners("pressure", o);
    }

    @Override
    public void onAccuracyChanged(Sensor s, int a) { }

    @Override
    protected void handleOnDestroy() {
        if (sm != null) sm.unregisterListener(this);
    }
}
