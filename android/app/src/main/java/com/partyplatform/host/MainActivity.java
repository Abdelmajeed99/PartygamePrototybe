package com.partyplatform.host;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private final HostState.Listener hostStateListener = hosting ->
        runOnUiThread(() -> {
            applyKeepScreenOn(hosting);
            if (!hosting) {
                returnToLauncherIfNeeded();
            }
        });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Register the app's own Capacitor plugin (exposes LAN address lookup,
        // permissions and the hosting foreground service to the launcher page).
        registerPlugin(HostRuntimePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        HostState.addListener(hostStateListener);
        applyKeepScreenOn(HostState.isHosting());
    }

    @Override
    public void onResume() {
        super.onResume();
        // While hosting, keep the host screen (and its QR code) awake.
        applyKeepScreenOn(HostState.isHosting());
    }

    @Override
    public void onDestroy() {
        HostState.removeListener(hostStateListener);
        super.onDestroy();
    }

    private void applyKeepScreenOn(boolean keepOn) {
        if (getWindow() == null) {
            return;
        }
        if (keepOn) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    /**
     * Hosting was stopped (notification "Stop hosting" action or the service
     * being torn down). If the WebView is still showing the server-hosted host
     * screen, go back to the bundled launcher page instead of leaving a dead
     * game screen on display.
     */
    private void returnToLauncherIfNeeded() {
        if (bridge == null) {
            return;
        }
        WebView webView = bridge.getWebView();
        String localUrl = bridge.getLocalUrl();
        if (webView == null || localUrl == null) {
            return;
        }
        String currentUrl = webView.getUrl();
        if (currentUrl == null || !currentUrl.startsWith(localUrl)) {
            webView.loadUrl(localUrl + "/");
        }
    }
}
