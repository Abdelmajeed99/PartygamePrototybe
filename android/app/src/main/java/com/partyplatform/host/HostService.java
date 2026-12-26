package com.partyplatform.host;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import android.annotation.SuppressLint;

/**
 * Foreground service that keeps the embedded HTTP/WebSocket server (the party
 * platform's untouched Node.js server running on a nodejs-mobile thread in
 * this process) alive while the phone screen is locked or the app is in the
 * background.
 *
 * It also holds a partial wake lock and a Wi-Fi lock so the CPU and Wi-Fi
 * radio keep serving players, and posts an ongoing notification with a
 * "Stop hosting" action. Removing the app from Recents stops hosting too.
 */
public class HostService extends Service {

    static final String ACTION_START = "com.partyplatform.host.action.START_HOSTING";
    static final String ACTION_STOP = "com.partyplatform.host.action.STOP_HOSTING";

    private static final String CHANNEL_ID = "party_host_status";
    private static final int NOTIFICATION_ID = 4101;

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            HostController.stop(this);
            return START_NOT_STICKY;
        }
        if (!HostState.isHosting()) {
            // Nothing is hosting (stale start or redelivery): do not show a
            // notification for a server that does not exist.
            stopSelf();
            return START_NOT_STICKY;
        }

        acquireLocks();
        try {
            Notification notification = buildNotification();
            int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                : 0;
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type);
        } catch (Exception error) {
            // Without a foreground service Android may freeze or kill the
            // process at any moment, so do not pretend to be hosting.
            HostController.stop(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // User swiped the host app away from Recents: nobody can see the QR
        // code any more, so end hosting and shut the game server down.
        HostController.stop(this);
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        // HostController.stop() already signaled Node and cleared the state.
        // If the service is destroyed some other way while still marked as
        // hosting, stop the embedded server so it is never left running
        // without the foreground service that keeps the process alive.
        if (HostState.isHosting()) {
            HostController.signalNodeStop(this);
            HostState.clear();
        }
        releaseLocks();
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {
            // Service was never in the foreground.
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createNotificationChannel() {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription(getString(R.string.notification_channel_description));
        channel.setShowBadge(false);
        channel.enableLights(false);
        channel.enableVibration(false);
        channel.setSound(null, null);
        manager.createNotificationChannel(channel);
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, HostService.class).setAction(ACTION_STOP);
        PendingIntent stopPendingIntent = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String address = HostState.getLanIp() + ":" + HostState.getPort();
        String text = getString(R.string.notification_text, address);
        String bigText = text + " " + getString(R.string.notification_big_text);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_party)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(bigText))
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(0, getString(R.string.notification_stop), stopPendingIntent)
            .build();
    }

    @SuppressLint("WakelockTimeout")
    private void acquireLocks() {
        try {
            if (wakeLock == null) {
                PowerManager powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (powerManager != null) {
                    wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PartyHost:game-server");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire();
            }
        } catch (Exception ignored) {
            // Keep hosting even if the wake lock is unavailable.
        }

        try {
            if (wifiLock == null) {
                WifiManager wifiManager = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifiManager != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wifiManager.createWifiLock(mode, "PartyHost:game-server");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (Exception ignored) {
            // Keep hosting even if the Wi-Fi lock is unavailable.
        }
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
            // Already released.
        }
        wakeLock = null;
        try {
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (Exception ignored) {
            // Already released.
        }
        wifiLock = null;
    }
}
