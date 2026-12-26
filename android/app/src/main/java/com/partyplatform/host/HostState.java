package com.partyplatform.host;

import java.util.concurrent.CopyOnWriteArrayList;

/**
 * In-process hosting state shared by the launcher plugin, the foreground service
 * and {@link MainActivity}. Everything lives in the app process (the embedded
 * Node.js runtime runs on a thread of the same process), so process-static state
 * is accurate for as long as the server can possibly be alive.
 */
final class HostState {

    interface Listener {
        void onHostingChanged(boolean hosting);
    }

    static final int DEFAULT_PORT = 3000;

    private static final CopyOnWriteArrayList<Listener> listeners = new CopyOnWriteArrayList<>();

    private static boolean hosting;
    private static String lanIp;
    private static String interfaceName;
    private static boolean hotspot;
    private static int port = DEFAULT_PORT;
    private static boolean notificationAllowed;

    private HostState() {}

    static synchronized void start(
        String ip,
        String iface,
        boolean isHotspot,
        int listenPort,
        boolean notificationsAllowed
    ) {
        hosting = true;
        lanIp = ip;
        interfaceName = iface;
        hotspot = isHotspot;
        port = listenPort;
        notificationAllowed = notificationsAllowed;
        notifyListeners(true);
    }

    static synchronized void clear() {
        if (!hosting && lanIp == null) {
            return;
        }
        hosting = false;
        lanIp = null;
        interfaceName = null;
        hotspot = false;
        notificationAllowed = false;
        notifyListeners(false);
    }

    private static void notifyListeners(boolean value) {
        for (Listener listener : listeners) {
            try {
                listener.onHostingChanged(value);
            } catch (RuntimeException ignored) {
                // A broken listener must not break hosting state changes.
            }
        }
    }

    static void addListener(Listener listener) {
        if (listener != null) {
            listeners.addIfAbsent(listener);
        }
    }

    static void removeListener(Listener listener) {
        listeners.remove(listener);
    }

    static boolean isHosting() {
        return hosting;
    }

    static String getLanIp() {
        return lanIp;
    }

    static String getInterfaceName() {
        return interfaceName;
    }

    static boolean isHotspot() {
        return hotspot;
    }

    static int getPort() {
        return port;
    }

    static boolean isNotificationAllowed() {
        return notificationAllowed;
    }
}
