package com.voltatech.landlordhub;

import android.app.Activity;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.IBinder;
import android.util.Log;

/** The parts Android asks of an SMS app. Only Add does anything: it puts one test SMS in the inbox. */
public final class TestSmsApp {
    private TestSmsApp() {}

    public static class Add extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent i) {
            ContentValues v = new ContentValues();
            v.put("address", i.getStringExtra("from"));
            v.put("body", i.getStringExtra("body"));
            v.put("date", i.getLongExtra("date", 0));
            v.put("read", 1);
            try { Log.i("CheckPaymentTest", "added " + c.getContentResolver().insert(Uri.parse("content://sms/inbox"), v)); }
            catch (Exception e) { Log.e("CheckPaymentTest", "not added", e); }
        }
    }
    public static class Deliver extends BroadcastReceiver { @Override public void onReceive(Context c, Intent i) {} }
    public static class Mms extends BroadcastReceiver { @Override public void onReceive(Context c, Intent i) {} }
    public static class Compose extends Activity {}
    public static class Reply extends Service { @Override public IBinder onBind(Intent i) { return null; } }
}
