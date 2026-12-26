package com.partyplatform.host;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native bridge used by the Capacitor launcher page (mobile/launcher):
 *
 *   startHosting()    asks for runtime permissions (local network on Android 17+,
 *                     notifications on Android 13+), finds the phone's Wi-Fi or
 *                     hotspot address and starts the foreground HostService.
 *   stopHosting()     signals the embedded Node server to close and stops it.
 *   getHostingState() lets a recreated launcher jump straight back to the host
 *                     screen while the server is still running.
 *   openAppSettings() deep-links to this app's system settings page.
 */
@CapacitorPlugin(
    name = "HostRuntime",
    permissions = {
        @Permission(alias = "localNetwork", strings = { Manifest.permission.ACCESS_LOCAL_NETWORK }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
    }
)
public class HostRuntimePlugin extends Plugin {

    // API 37 = Android 17, where ACCESS_LOCAL_NETWORK becomes mandatory for
    // apps targeting 37+. Keep the number literal so older SDK stubs compile.
    private static final int SDK_ANDROID_17 = 37;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        executor.shutdownNow();
    }

    @PluginMethod
    public void startHosting(PluginCall call) {
        if (HostState.isHosting()) {
            call.resolve(buildInfo());
            return;
        }
        if (needsLocalNetworkPermission()) {
            requestPermissionForAlias("localNetwork", call, "localNetworkPermissionCallback");
        } else {
            continueAfterLocalNetwork(call);
        }
    }

    private boolean needsLocalNetworkPermission() {
        return Build.VERSION.SDK_INT >= SDK_ANDROID_17 && getPermissionState("localNetwork") != PermissionState.GRANTED;
    }

    @PermissionCallback
    private void localNetworkPermissionCallback(PluginCall call) {
        if (getPermissionState("localNetwork") != PermissionState.GRANTED) {
            call.reject(
                "Local network access is needed so phones on this Wi-Fi or hotspot can reach the host.",
                "LOCAL_NETWORK_DENIED"
            );
            return;
        }
        continueAfterLocalNetwork(call);
    }

    private void continueAfterLocalNetwork(PluginCall call) {
        if (needsNotificationPermission()) {
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
        } else {
            beginHosting(call);
        }
    }

    private boolean needsNotificationPermission() {
        return (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        );
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        // Notifications are optional for hosting. If declined, the foreground
        // service still runs (Android lists it in the task manager) but the
        // "Stop hosting" notification is hidden.
        beginHosting(call);
    }

    private void beginHosting(PluginCall call) {
        final Context context = getContext().getApplicationContext();
        executor.execute(() -> {
            if (HostState.isHosting()) {
                call.resolve(buildInfo());
                return;
            }
            final LanAddressResolver.Result lan;
            try {
                lan = LanAddressResolver.resolve(context);
            } catch (Exception error) {
                call.reject("Could not read the phone's network addresses.", "LAN_LOOKUP_FAILED", error);
                return;
            }
            if (lan == null) {
                call.reject(
                    "No Wi-Fi or hotspot address found. Connect to Wi-Fi or turn on the phone's hotspot, then try again.",
                    "NO_LAN_ADDRESS"
                );
                return;
            }
            boolean notificationsAllowed =
                Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED;
            try {
                HostController.start(context, lan.ip, lan.interfaceName, lan.isHotspot, notificationsAllowed);
            } catch (Exception error) {
                HostState.clear();
                String message = error.getMessage();
                call.reject(
                    "Could not start hosting" + (message != null ? ": " + message : "."),
                    "SERVICE_START_FAILED",
                    error
                );
                return;
            }
            call.resolve(buildInfo());
        });
    }

    @PluginMethod
    public void stopHosting(PluginCall call) {
        executor.execute(() -> {
            HostController.stop(getContext());
            call.resolve();
        });
    }

    @PluginMethod
    public void getHostingState(PluginCall call) {
        JSObject state = new JSObject();
        state.put("hosting", HostState.isHosting());
        if (HostState.getLanIp() != null) {
            state.put("lanIp", HostState.getLanIp());
        }
        state.put("port", HostState.getPort());
        call.resolve(state);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null)
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open the app settings screen.", "SETTINGS_FAILED", error);
        }
    }

    private JSObject buildInfo() {
        JSObject info = new JSObject();
        if (HostState.getLanIp() != null) {
            info.put("lanIp", HostState.getLanIp());
        }
        if (HostState.getInterfaceName() != null) {
            info.put("interfaceName", HostState.getInterfaceName());
        }
        info.put("isHotspot", HostState.isHotspot());
        info.put("port", HostState.getPort());
        info.put("notificationAllowed", HostState.isNotificationAllowed());
        return info;
    }
}
