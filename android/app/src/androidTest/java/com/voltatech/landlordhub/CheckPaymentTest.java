package com.voltatech.landlordhub;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.app.UiAutomation;
import android.content.Intent;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.util.Log;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * The landlord's Check, on a real Android phone: real app, real SMS inbox, real permission question.
 * SMS with the networks' wording (made-up names, numbers and IDs) are put on the phone, a tenant's payment is
 * reported, Check is tapped, SMS is allowed on Android's own dialog, and the exact message must appear.
 */
@RunWith(AndroidJUnit4.class)
public class CheckPaymentTest {
    private static final String TAG = "CheckPaymentTest";
    private final UiAutomation ui = InstrumentationRegistry.getInstrumentation().getUiAutomation();
    private final UiDevice phone = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
    private ActivityScenario<MainActivity> app;

    /** Runs a script as the phone's shell (the script goes in through stdin, so quotes work). */
    private String sh(String script) throws Exception {
        ParcelFileDescriptor[] p = ui.executeShellCommandRw("sh");
        try (OutputStream o = new ParcelFileDescriptor.AutoCloseOutputStream(p[1])) { o.write((script + "\nexit\n").getBytes(StandardCharsets.UTF_8)); }
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        try (InputStream i = new ParcelFileDescriptor.AutoCloseInputStream(p[0])) { byte[] buf = new byte[4096]; int n; while ((n = i.read(buf)) > 0) b.write(buf, 0, n); }
        return b.toString("UTF-8");
    }

    private void sms(String from, String body, long at) {
        Intent i = new Intent().setClassName("com.voltatech.landlordhub.test", TestSmsApp.Add.class.getName());
        i.addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES | Intent.FLAG_RECEIVER_FOREGROUND);
        InstrumentationRegistry.getInstrumentation().getTargetContext().sendBroadcast(i.putExtra("from", from).putExtra("body", body).putExtra("date", at));
    }

    private String js(String code) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        String[] out = new String[1];
        app.onActivity((a) -> a.getBridge().getWebView().evaluateJavascript("(function(){try{" + code + "}catch(e){return 'ERR '+e}})()", (v) -> { out[0] = v; done.countDown(); }));
        assertTrue("page answered", done.await(20, TimeUnit.SECONDS));
        return new JSONArray("[" + out[0] + "]").optString(0);
    }

    private String waitJs(String code, String what) throws Exception {
        String v = "";
        for (int i = 0; i < 60; i++) { v = js(code); if (!v.isEmpty() && !"null".equals(v) && !"false".equals(v) && !v.startsWith("ERR")) return v; SystemClock.sleep(500); }
        shot("failed");
        throw new AssertionError("Timed out: " + what + " (last: " + v + ") page: " + js("return document.body.innerText.slice(0,1500)"));
    }

    private void shot(String name) {
        File dir = InstrumentationRegistry.getInstrumentation().getTargetContext().getExternalFilesDir("shots");
        if (dir != null) phone.takeScreenshot(new File(dir, name + ".png"));
    }

    /** The tenant's report: amount, time and the pasted "sent" message. */
    private void report(int amount, String when, String ref, String method) throws Exception {
        js("var s=JSON.parse(localStorage.getItem('landlordhub.v1'));var p=s.payments.filter(function(x){return x.id==='pPending1'})[0];"
                + "p.status='pending';p.by='link';p.amount=" + amount + ";p.date='" + when.substring(0, 10) + "';p.sentAt='" + when + "';p.ref='" + ref + "';p.method='" + method + "';p.receipt=null;p.smsTxn='';p.verified='';p.sms='';"
                + "localStorage.setItem('landlordhub.v1',JSON.stringify(s));location.hash='#/home';location.reload();return 'ok'");
        SystemClock.sleep(3000);
        waitJs("return !!document.querySelector('[data-action=payCheck]')", "Check button");
    }

    @Test
    public void checkShowsTheExactMessage() throws Exception {
        // Only the phone's SMS app may add SMS, so for this test that is the test app (TestSmsApp).
        String role = "android.app.role.SMS", was = sh("cmd role get-role-holders " + role + " 2>&1").trim();
        Log.i(TAG, "SMS app was " + was + ", now " + sh("cmd role add-role-holder " + role + " com.voltatech.landlordhub.test 2>&1; cmd role get-role-holders " + role + " 2>&1"));
        long now = System.currentTimeMillis(), at = now - 60 * 60 * 1000L, min = 60 * 1000L;
        String when = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(new Date(at));
        String ymd = when.substring(2, 10).replace("-", ""), hm = when.substring(11).replace(":", "");
        String dmy = when.substring(8, 10) + "-" + when.substring(5, 7) + "-" + when.substring(0, 4) + " " + when.substring(11);
        String airtel = "You have received ZMW 1.00 from 977000333 RUTH TEMBO.Dial *115# to check your new Bal. TID: PP" + ymd + "." + hm + ".I10001.";
        String mtn = "Yello.You have received ZMW 2.00 from Airtel NFS - Ruth Tembo (XXXXXXX0333) on your mobile money account at " + when.replace(" ", "T") + ":44.830. Message from sender: MP" + ymd + "." + hm + ".H10003. Financial Transaction ID: 11000000003";
        String nfs = "You have received K3 from RUTH TEMBO. Txn. ID: CI" + ymd + "." + hm + ".B10004. Reason: Data.";
        String nfs2 = "Money received ZMW 3.00 from 0245970 NFS SETTLEMENT ACCOUNT. Dial *115# to check balance. Deposits are free. TID: CI" + ymd + "." + hm + ".B10004";
        String mtnMtn = "Yello.You have received ZMW 4.00 from Peter Zulu on your mobile money account at " + when + ":46. Message from sender: . Financial Transaction ID: 11000000004. Dial *115# to view balance. Thank you for using Momo from MTN.";
        String zamtel = "Dear JOHN PHIRI, you have received ZMW 5.00 from ruth tembo - 977000333 on " + dmy + ":02 under Txn ID: BBTGXXLP. Your account balance is now ZMW 46.00. Manage your money smarter download the MyZamtel App today!";
        sms("AirtelMoney", airtel, at);
        sms("MoMo", mtn, at);
        sms("115", nfs, at);
        sms("115", nfs2, at + 1000);
        sms("MoMo", mtnMtn, at);
        sms("Zamtel", zamtel, at);
        sms("+260977000999", airtel.replace("I10001", "I99999"), at);      // a person copying a payment message
        sms("AirtelMoney", airtel.replace("I10001", "I55555"), at - 90 * min); // right amount, wrong time
        sms("+260977000999", "Hi, have you received the parcel?", at);
        String stored = "";
        for (int i = 0; i < 20 && !(stored.contains("parcel") && stored.contains("BBTGXXLP") && stored.contains("I10001")); i++) { SystemClock.sleep(1000); stored = sh("content query --uri content://sms/inbox --projection address:body 2>&1"); }
        Log.i(TAG, "Inbox: " + stored);
        if (!was.isEmpty()) sh("cmd role add-role-holder " + role + " " + was + " 2>&1");
        assertTrue("test SMS are on the phone: " + stored, stored.contains("I10001") && stored.contains("BBTGXXLP"));

        app = ActivityScenario.launch(MainActivity.class);
        waitJs("return document.body.innerText.indexOf('explore the demo')>=0", "start screen");
        assertEquals("the app can reach the phone", "object", js("return typeof window.LHNative"));
        js("var b=[].slice.call(document.querySelectorAll('button')).filter(function(x){return x.textContent.trim()==='Landlord'})[0];b.click();return 'ok'");
        waitJs("return !!localStorage.getItem('landlordhub.v1')&&location.hash.indexOf('home')>=0", "demo home");
        SystemClock.sleep(1500);

        report(1, when, "PP" + ymd + "." + hm + ".I10001", "Airtel Money");
        js("document.querySelector('[data-action=payCheck]').click();return 'ok'");
        waitJs("return !!document.querySelector('[data-action=smsAllow]')", "the app explains why it asks for SMS");
        assertEquals("no paste box", "0", js("return String(document.querySelectorAll('[data-input=payCheck]').length)"));
        shot("1-asks");
        js("document.querySelector('[data-action=smsAllow]').click();return 'ok'");
        UiObject2 allow = phone.wait(Until.findObject(By.res(Pattern.compile(".*permission_allow_button"))), 15000);
        assertTrue("Android's own question appears", allow != null);
        shot("2-android-question");
        allow.click();

        found(airtel, 1, "3-airtel");
        check(2, when, "MP" + ymd + "." + hm + ".H10003", "Airtel Money", mtn, "4-airtel-to-mtn");
        check(3, when, "11000000777", "MTN MoMo", nfs, "5-mtn-to-airtel");
        check(4, when, "11000000004", "MTN MoMo", mtnMtn, "6-mtn-to-mtn");
        check(5, when, "BBTGXXLP", "Zamtel Kwacha", zamtel, "7-zamtel");

        // Confirm it: the payment is recorded with that message's ID.
        js("document.querySelector('[data-action=smsConfirm]').click();return 'ok'");
        waitJs("var p=JSON.parse(localStorage.getItem('landlordhub.v1')).payments.filter(function(x){return x.id==='pPending1'})[0];return p.status==='confirmed'&&p.verified==='sms'&&p.smsTxn==='BBTGXXLP'", "confirmed");
        shot("8-confirmed");

        // Nothing for this amount: says so, and what it could see.
        report(777, when, "", "Airtel Money");
        js("document.querySelector('[data-action=payCheck]').click();return 'ok'");
        String none = waitJs("var b=document.getElementById('sms-find');return b&&b.innerText.indexOf('No matching message found')>=0?b.innerText:''", "nothing found");
        assertTrue(none, none.contains("The newest payment message Landlord Hub can see is from"));
        shot("9-none");
    }

    private void check(int amount, String when, String ref, String method, String body, String name) throws Exception {
        report(amount, when, ref, method);
        js("document.querySelector('[data-action=payCheck]').click();return 'ok'");
        found(body, amount, name);
    }

    private void found(String body, int amount, String name) throws Exception {
        waitJs("var b=document.getElementById('sms-find');return !!(b&&(b.querySelector('.sms-body')||b.innerText.indexOf('No matching')>=0))", "result for K" + amount);
        SystemClock.sleep(700);
        shot(name);
        JSONObject r = new JSONObject(js("var b=document.getElementById('sms-find');return JSON.stringify({n:b.querySelectorAll('.sms-card').length,t:(b.querySelector('.sms-body')||{}).textContent||'',all:b.innerText})"));
        Log.i(TAG, name + ": " + r);
        assertEquals("exact message for K" + amount + ": " + r, body, r.getString("t"));
        assertEquals("only that one: " + r, 1, r.getInt("n"));
    }
}
