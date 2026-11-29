package com.voltatech.landlordhub;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;

/**
 * Speaking answers to the step-by-step helper (used from native.js).
 *
 * Only the phone's ON-DEVICE speech recogniser is used (Android 12 and newer, when the phone has it):
 * the voice is turned into words on the phone itself and is never sent to Google or any other
 * server. Phones without on-device recognition simply don't show the microphone; the app never falls
 * back to the ordinary recogniser, which may send the recording to a server.
 */
@CapacitorPlugin(name = "Voice", permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "mic") })
public class VoicePlugin extends Plugin {
    private SpeechRecognizer recognizer;
    private PluginCall waiting;

    private boolean onDevice() {
        return Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext());
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", onDevice());
        call.resolve(r);
    }

    /** Listens once and resolves with { text }. Rejects with a short code the app explains. */
    @PluginMethod
    public void listen(PluginCall call) {
        if (!onDevice()) { call.reject("Voice works only on phones that understand speech without the internet.", "unavailable"); return; }
        if (getPermissionState("mic") != PermissionState.GRANTED) { requestPermissionForAlias("mic", call, "micAnswered"); return; }
        start(call);
    }

    @PermissionCallback
    private void micAnswered(PluginCall call) {
        if (getPermissionState("mic") == PermissionState.GRANTED) start(call);
        else call.reject("Landlord Hub may not use the microphone.", "denied");
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> { if (recognizer != null) recognizer.stopListening(); });
        call.resolve();
    }

    private void start(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            finish(null, "busy", "Listening was stopped.");
            waiting = call;
            try {
                recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext());
            } catch (Exception e) {
                finish(null, "unavailable", "Voice isn't available on this phone.");
                return;
            }
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onResults(Bundle b) {
                    ArrayList<String> said = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    finish(said != null && !said.isEmpty() ? said.get(0) : "", null, null);
                }
                @Override public void onError(int error) {
                    String code;
                    switch (error) {
                        case SpeechRecognizer.ERROR_NO_MATCH: case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: code = "nothing"; break;
                        case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: code = "denied"; break;
                        case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED: case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE: code = "language"; break;
                        default: code = "failed";
                    }
                    finish(null, code, "Voice didn't work.");
                }
                @Override public void onReadyForSpeech(Bundle b) { }
                @Override public void onBeginningOfSpeech() { }
                @Override public void onRmsChanged(float v) { }
                @Override public void onBufferReceived(byte[] bytes) { }
                @Override public void onEndOfSpeech() { }
                @Override public void onPartialResults(Bundle b) { }
                @Override public void onEvent(int t, Bundle b) { }
            });
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-GB");
            i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            recognizer.startListening(i);
        });
    }

    /** Answers the waiting call once, then lets the recogniser go. */
    private void finish(String text, String code, String message) {
        PluginCall c = waiting;
        waiting = null;
        if (recognizer != null) { try { recognizer.destroy(); } catch (Exception ignored) { } recognizer = null; }
        if (c == null) return;
        if (code != null) { c.reject(message, code); return; }
        JSObject r = new JSObject();
        r.put("text", text == null ? "" : text);
        c.resolve(r);
    }

    @Override
    protected void handleOnPause() {
        getActivity().runOnUiThread(() -> finish(null, "busy", "Listening was stopped."));
    }
}
