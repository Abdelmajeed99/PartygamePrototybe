package com.partyplatform.host;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;

/**
 * Starts and stops the hosting session: keeps {@link HostState} in sync, signals
 * the embedded Node.js server to shut down and runs {@link HostService} in the
 * foreground while hosting.
 */
final class HostController {

    /** File in filesDir watched by mobile/server-entry.ts to close the server. */
    static final String STOP_COMMAND_FILE = "party-host-command";

    private HostController() {}

    /**
     * Writes a fresh token into the stop-command file. The embedded Node.js
     * server polls this file (fs.watchFile) and closes its HTTP/WebSocket server
     * when it sees a token different from the last one it handled.
     */
    static void signalNodeStop(Context context) {
        try {
            File file = new File(context.getFilesDir(), STOP_COMMAND_FILE);
            File parent = file.getParentFile();
            if (parent != null && !parent.exists()) {
                //noinspection ResultOfMethodCallIgnored
                parent.mkdirs();
            }
            byte[] token = UUID.randomUUID().toString().getBytes(StandardCharsets.UTF_8);
            // Write to a temporary file and rename atomically so the Node.js
            // watcher can never observe a truncated (empty) token.
            File temp = new File(file.getParentFile(), STOP_COMMAND_FILE + ".tmp");
            try (FileOutputStream out = new FileOutputStream(temp, false)) {
                out.write(token);
                out.flush();
                out.getFD().sync();
            }
            if (!temp.renameTo(file)) {
                try (FileOutputStream out = new FileOutputStream(file, false)) {
                    out.write(token);
                    out.flush();
                    out.getFD().sync();
                }
                //noinspection ResultOfMethodCallIgnored
                temp.delete();
            }
        } catch (Exception ignored) {
            // Node also stops when the process dies; nothing else we can do here.
        }
    }

    static void start(
        Context context,
        String lanIp,
        String interfaceName,
        boolean isHotspot,
        boolean notificationsAllowed
    ) {
        Context app = context.getApplicationContext();
        HostState.start(lanIp, interfaceName, isHotspot, HostState.DEFAULT_PORT, notificationsAllowed);
        Intent intent = new Intent(app, HostService.class).setAction(HostService.ACTION_START);
        ContextCompat.startForegroundService(app, intent);
    }

    static void stop(Context context) {
        Context app = context.getApplicationContext();
        signalNodeStop(app);
        HostState.clear();
        try {
            app.stopService(new Intent(app, HostService.class));
        } catch (Exception ignored) {
            // Service was not running.
        }
    }
}
