package com.partyplatform.host;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Finds the private IPv4 address that phones on the same Wi-Fi or on this
 * phone's hotspot should use to reach the embedded server.
 *
 * The address shown in the QR code must never be loopback or a cellular
 * carrier address, so only RFC 1918 addresses on non-cellular, non-VPN
 * interfaces are considered. A dedicated hotspot / USB-tethering interface
 * wins over a Wi-Fi station address when both exist.
 */
final class LanAddressResolver {

    static final class Result {

        final String ip;
        final String interfaceName;
        final boolean isHotspot;

        Result(String ip, String interfaceName, boolean isHotspot) {
            this.ip = ip;
            this.interfaceName = interfaceName;
            this.isHotspot = isHotspot;
        }
    }

    private static final int PRIORITY_HOTSPOT = 1;
    private static final int PRIORITY_WIFI_STATION = 2;
    private static final int PRIORITY_ETHERNET = 3;
    private static final int PRIORITY_OTHER = 4;

    private static final class Candidate {

        final String ip;
        final String interfaceName;
        final int priority;

        Candidate(String ip, String interfaceName, int priority) {
            this.ip = ip;
            this.interfaceName = interfaceName;
            this.priority = priority;
        }
    }

    private LanAddressResolver() {}

    static Result resolve(Context context) {
        Set<String> stationInterfaces = new HashSet<>();
        Set<String> ethernetInterfaces = new HashSet<>();
        Set<String> stationAddresses = new HashSet<>();

        collectConnectivityNetworks(context, stationInterfaces, ethernetInterfaces, stationAddresses);
        collectWifiManagerAddress(context, stationAddresses);

        List<Candidate> candidates = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            if (interfaces != null) {
                for (NetworkInterface networkInterface : Collections.list(interfaces)) {
                    if (networkInterface == null || !networkInterface.isUp() || networkInterface.isLoopback()) {
                        continue;
                    }
                    String rawName = networkInterface.getName();
                    if (rawName == null) {
                        continue;
                    }
                    String name = rawName.toLowerCase(Locale.ROOT);
                    if (isIgnoredInterface(name)) {
                        continue;
                    }
                    for (InetAddress address : Collections.list(networkInterface.getInetAddresses())) {
                        if (!(address instanceof Inet4Address) || !isPrivateIpv4(address)) {
                            continue;
                        }
                        String ip = address.getHostAddress();
                        if (ip == null || ip.isEmpty()) {
                            continue;
                        }
                        int priority = classify(name, ip, stationInterfaces, ethernetInterfaces, stationAddresses);
                        candidates.add(new Candidate(ip, rawName, priority));
                    }
                }
            }
        } catch (Exception ignored) {
            // Fall through with whatever was collected.
        }

        if (candidates.isEmpty()) {
            return null;
        }
        Collections.sort(candidates, (a, b) -> Integer.compare(a.priority, b.priority));
        Candidate best = candidates.get(0);
        return new Result(best.ip, best.interfaceName, best.priority == PRIORITY_HOTSPOT);
    }

    private static void collectConnectivityNetworks(
        Context context,
        Set<String> stationInterfaces,
        Set<String> ethernetInterfaces,
        Set<String> stationAddresses
    ) {
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) {
                return;
            }
            Network[] networks = cm.getAllNetworks();
            if (networks == null) {
                return;
            }
            for (Network network : networks) {
                NetworkCapabilities capabilities = cm.getNetworkCapabilities(network);
                LinkProperties linkProperties = cm.getLinkProperties(network);
                if (capabilities == null || linkProperties == null) {
                    continue;
                }
                boolean wifi = capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
                boolean ethernet = capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
                if (!wifi && !ethernet) {
                    // Cellular, VPN, Bluetooth, satellite, etc. are never a LAN target.
                    continue;
                }
                String iface = linkProperties.getInterfaceName();
                if (iface != null) {
                    if (wifi) {
                        stationInterfaces.add(iface.toLowerCase(Locale.ROOT));
                    } else {
                        ethernetInterfaces.add(iface.toLowerCase(Locale.ROOT));
                    }
                }
                for (LinkAddress linkAddress : linkProperties.getLinkAddresses()) {
                    InetAddress address = linkAddress.getAddress();
                    if (address instanceof Inet4Address && isPrivateIpv4(address)) {
                        String ip = address.getHostAddress();
                        if (ip != null && !ip.isEmpty()) {
                            stationAddresses.add(ip);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // Runtime permission for network state missing or service unavailable.
        }
    }

    private static void collectWifiManagerAddress(Context context, Set<String> stationAddresses) {
        try {
            WifiManager wifiManager = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifiManager == null) {
                return;
            }
            WifiInfo info = wifiManager.getConnectionInfo();
            if (info == null) {
                return;
            }
            String ip = intToIpv4(info.getIpAddress());
            if (ip != null && isPrivateIpv4String(ip)) {
                stationAddresses.add(ip);
            }
        } catch (Exception ignored) {
            // Not fatal; ConnectivityManager data is usually enough.
        }
    }

    private static int classify(
        String iface,
        String ip,
        Set<String> stationInterfaces,
        Set<String> ethernetInterfaces,
        Set<String> stationAddresses
    ) {
        // 1. Interfaces that ConnectivityManager / WifiManager confirm are a
        //    Wi-Fi station or wired network. The IP check catches devices
        //    where getInterfaceName() is unavailable.
        if (stationInterfaces.contains(iface) || stationAddresses.contains(ip)) {
            return PRIORITY_WIFI_STATION;
        }
        // 2. Hotspot AP and USB tethering interfaces.
        if (isHotspotInterfaceName(iface)) {
            return PRIORITY_HOTSPOT;
        }
        // 3. A Wi-Fi interface that is up with a private address but is not a
        //    registered station network is normally a SoftAP on wlan0.
        if (iface.startsWith("wlan")) {
            return PRIORITY_HOTSPOT;
        }
        // 4. Wired / USB Ethernet.
        if (ethernetInterfaces.contains(iface) || iface.startsWith("eth")) {
            return PRIORITY_ETHERNET;
        }
        return PRIORITY_OTHER;
    }

    private static boolean isHotspotInterfaceName(String name) {
        return (
            name.startsWith("swlan") ||
            name.startsWith("softap") ||
            name.startsWith("ap") ||
            name.startsWith("wlan1") ||
            name.startsWith("wlan2") ||
            name.startsWith("rndis") ||
            name.startsWith("usb") ||
            name.startsWith("ncm") ||
            name.startsWith("tether")
        );
    }

    private static boolean isIgnoredInterface(String name) {
        return (
            name.startsWith("lo") ||
            name.startsWith("rmnet") ||
            name.startsWith("ccmni") ||
            name.startsWith("ccemni") ||
            name.startsWith("pdp") ||
            name.startsWith("dummy") ||
            name.startsWith("tun") ||
            name.startsWith("ppp") ||
            name.startsWith("sit") ||
            name.startsWith("ipv6") ||
            name.startsWith("p2p") ||
            name.startsWith("clat") ||
            name.startsWith("v4-") ||
            name.startsWith("radio") ||
            name.startsWith("hsi") ||
            name.startsWith("dym") ||
            name.startsWith("bond") ||
            name.startsWith("vti") ||
            name.startsWith("xfrm") ||
            name.startsWith("gre") ||
            name.startsWith("ipsec") ||
            name.startsWith("erspan") ||
            name.startsWith("ifb") ||
            name.startsWith("nav") ||
            name.startsWith("bt-pan")
        );
    }

    private static boolean isPrivateIpv4(InetAddress address) {
        byte[] bytes = address.getAddress();
        return bytes != null && bytes.length == 4 && isPrivateIpv4(bytes[0] & 0xff, bytes[1] & 0xff);
    }

    private static boolean isPrivateIpv4String(String ip) {
        String[] parts = ip.split("\\.");
        if (parts.length != 4) {
            return false;
        }
        try {
            int first = Integer.parseInt(parts[0]);
            int second = Integer.parseInt(parts[1]);
            return isPrivateIpv4(first, second);
        } catch (NumberFormatException error) {
            return false;
        }
    }

    private static boolean isPrivateIpv4(int first, int second) {
        return first == 10 || (first == 172 && second >= 16 && second <= 31) || (first == 192 && second == 168);
    }

    private static String intToIpv4(int ip) {
        if (ip == 0) {
            return null;
        }
        return ((ip & 0xff) + "." + ((ip >> 8) & 0xff) + "." + ((ip >> 16) & 0xff) + "." + ((ip >> 24) & 0xff));
    }
}
