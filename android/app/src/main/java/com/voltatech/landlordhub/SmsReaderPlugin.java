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
     * for messages from MoMo / MTN / Airtel / Zamtel senders, so personal messages are never read. Nothing
     * is stored or sent anywhere: the app compares them on the phone and shows the ones that fit.
     */
    @PluginMethod
    public void findPayments(PluginCall call) {
        if (getPermissionState(INBOX) != PermissionState.GRANTED) { call.reject("Not allowed to read SMS", "DENIED"); return; }
        final long from = call.getLong("from", 0L), to = call.getLong("to", Long.MAX_VALUE);
        getBridge().execute(() -> {
            JSArray out = new JSArray();
            String[] cols = { Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE };
            String who = Telephony.Sms.ADDRESS + " LIKE ?";
            String where = Telephony.Sms.DATE + " BETWEEN ? AND ? AND (" + who + " OR " + who + " OR " + who + " OR " + who + " OR " + who + ")";
            String[] args = { String.valueOf(from), String.valueOf(to), "%momo%", "%mtn%", "%airtel%", "%zamtel%", "%kwacha%" };
            try (Cursor c = getContext().getContentResolver().query(Telephony.Sms.Inbox.CONTENT_URI, cols, where, args, Telephony.Sms.DATE + " DESC")) {
                while (c != null && c.moveToNext() && out.length() < 300) {
                    String sender = c.getString(0), body = c.getString(1);
                    if (!SmsStore.isTrustedSender(sender) || !SmsStore.isReceipt(body)) continue;
                    JSObject m = new JSObject();
                    m.put("from", sender);
                    m.put("body", body);
                    m.put("date", c.getLong(2));
                    out.put(m);
                }
            } catch (Exception e) {
                call.reject("Could not read the messages", "FAILED", e);
                return;
            }
            JSObject r = new JSObject();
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
