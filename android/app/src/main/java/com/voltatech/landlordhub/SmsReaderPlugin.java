package com.voltatech.landlordhub;

import android.Manifest;
import android.content.ComponentName;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.provider.Telephony;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The app's window onto MoMo, Airtel and Zamtel payment messages (used from native.js). Two ways:
 *  - Pop-ups: with Notification access on, PaymentNotificationListener passes on payment pop-ups.
 *  - Check: when the landlord taps Check on a reported payment, findPayments looks in the SMS inbox for
 *    the networks' "money received" messages around that time (READ_SMS, asked for at the first Check).
 */
@CapacitorPlugin(name = "SmsReader", permissions = { @Permission(alias = SmsReaderPlugin.INBOX, strings = { Manifest.permission.READ_SMS }) })
public class SmsReaderPlugin extends Plugin {
    static final String INBOX = "inbox";
    private static SmsReaderPlugin live;

    @Override
    public void load() { live = this; }

    @Override
    protected void handleOnDestroy() { if (live == this) live = null; }

    /** Called by PaymentNotificationListener. Returns true if the open app took the message. */
    static boolean deliverLive(String from, String body, long date) {
        SmsReaderPlugin p = live;
        if (p == null || p.getBridge() == null || p.getActivity() == null || !p.hasListeners("smsReceived")) return false;
        JSObject m = new JSObject();
        m.put("from", from);
        m.put("body", body);
        m.put("date", date);
        p.notifyListeners("smsReceived", m);
        // It stays in the store too; the app clears it after recording, so nothing is lost.
        return true;
    }

    private boolean listenerOn() {
        return NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", listenerOn());
        call.resolve(r);
    }

    /** Opens the phone's Notification access screen. The app checks again when the landlord comes back. */
    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (listenerOn()) { status(call); return; }
        Intent i;
        if (Build.VERSION.SDK_INT >= 30) {
            i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS);
            i.putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                    new ComponentName(getContext(), PaymentNotificationListener.class).flattenToString());
        } else {
            i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
        } catch (Exception e) {
            // Some phones don't have the detail screen: fall back to the list.
            Intent list = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(list);
        }
        JSObject r = new JSObject();
        r.put("granted", false);
        r.put("opened", true);
        call.resolve(r);
    }

    /** May the app look for payment SMS? state: granted | prompt | prompt-with-rationale | denied */
    @PluginMethod
    public void inboxStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("state", getPermissionState(INBOX).toString());
        call.resolve(r);
    }

    /** Shows Android's own permission question (the app has explained why first). */
    @PluginMethod
    public void allowInbox(PluginCall call) {
        if (getPermissionState(INBOX) == PermissionState.GRANTED) { inboxStatus(call); return; }
        requestPermissionForAlias(INBOX, call, "inboxAnswered");
    }

    @PermissionCallback
    private void inboxAnswered(PluginCall call) { inboxStatus(call); }

    /** Landlord Hub's page in the phone's settings, for when the permission was refused for good. */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /**
     * "Money received" SMS between two times, for the landlord's Check button. The search itself only asks
     * for messages worded that way, and leaves out anything sent from a person's phone number, so personal
     * messages are never passed on. Nothing is stored or sent anywhere: the app compares them on the phone.
     * The networks' sender name differs between phones ("AirtelMoney", "115" …), so core.js decides which
     * network wrote a message. Also returned, to explain an empty result: total (how many SMS this phone lets
     * the app see; only counted) and newest ({ from, date } of the latest money message, at any time).
     */
    @PluginMethod
    public void findPayments(PluginCall call) {
        if (getPermissionState(INBOX) != PermissionState.GRANTED) { call.reject("Not allowed to read SMS", "DENIED"); return; }
        final long from = call.getLong("from", 0L), to = call.getLong("to", Long.MAX_VALUE);
        getBridge().execute(() -> {
            JSArray out = new JSArray();
            JSObject r = new JSObject();
            Uri sms = Telephony.Sms.CONTENT_URI; // not only Inbox: some phones file network messages in their own folder
            String in = Telephony.Sms.TYPE + " NOT IN (2,3,4,5,6)"; // never what the landlord wrote
            String money = in + " AND (" + Telephony.Sms.BODY + " LIKE ? OR " + Telephony.Sms.BODY + " LIKE ?)";
            String[] cols = { Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE };
            String newest = Telephony.Sms.DATE + " DESC", a = "%you have%received%", b = "%money%received%";
            try {
                try (Cursor c = getContext().getContentResolver().query(sms, cols, money + " AND " + Telephony.Sms.DATE + " BETWEEN ? AND ?",
                        new String[] { a, b, String.valueOf(from), String.valueOf(to) }, newest)) {
                    while (c != null && c.moveToNext() && out.length() < 300) {
                        String sender = c.getString(0), body = c.getString(1);
                        if (!SmsStore.canBeNetwork(sender) || !SmsStore.isReceipt(body)) continue;
                        JSObject m = new JSObject();
                        m.put("from", sender);
                        m.put("body", body);
                        m.put("date", c.getLong(2));
                        out.put(m);
                    }
                }
                try (Cursor c = getContext().getContentResolver().query(sms, new String[] { Telephony.Sms._ID }, in, null, null)) {
                    r.put("total", c == null ? 0 : c.getCount());
                }
                try (Cursor c = getContext().getContentResolver().query(sms, cols, money, new String[] { a, b }, newest)) {
                    for (int i = 0; c != null && c.moveToNext() && i < 200; i++) {
                        if (!SmsStore.canBeNetwork(c.getString(0)) || !SmsStore.isReceipt(c.getString(1))) continue;
                        JSObject n = new JSObject();
                        n.put("from", c.getString(0));
                        n.put("date", c.getLong(2));
                        r.put("newest", n);
                        break;
                    }
                }
            } catch (Exception e) {
                call.reject("Could not read the messages", "FAILED", e);
                return;
            }
            r.put("messages", out);
            call.resolve(r);
        });
    }

    /** Messages kept while the app was closed. They are cleared once handed over. */
    @PluginMethod
    public void getPending(PluginCall call) {
        JSONArray list = SmsStore.takeAll(getContext());
        JSArray out = new JSArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null) out.put(o);
        }
        JSObject r = new JSObject();
        r.put("messages", out);
        call.resolve(r);
    }
}
