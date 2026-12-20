package se.laxlararen.app;

import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;

/**
 * Egen taligenkänning för Android, tänkt för högläsning.
 *
 * Skillnader mot @capacitor-community/speech-recognition:
 *  - Ber igenkännaren vänta längre på tystnad (barn läser långsamt och stannar upp).
 *    Googles igenkännare får ignorera detta – då startar appen bara om sessionen snabbt.
 *  - Skickar alltid exakt EN händelse "ended" per session, med orsak. Då behövs ingen vakt
 *    som gissar att sessionen tagit slut.
 *  - Kan tysta start-pipet under en kort stund när sessionen startas om (muteBeep).
 *  - Kan föredra igenkänning på enheten (preferOffline).
 *
 * JS-API (se src/platform.js):
 *   start({language, muteBeep, preferOffline, silenceMs})  -> resolve direkt
 *   stop()                                                  -> avbryter, ingen "ended"
 *   händelser: "result" {text}  (hela sessionens text, kumulativ)
 *              "ended"  {error?: string}
 *
 * Behörigheten RECORD_AUDIO begärs via @capacitor-community/speech-recognition (requestPermissions).
 */
@CapacitorPlugin(name = "LongSpeech")
public class LongSpeechPlugin extends Plugin {

    private SpeechRecognizer recognizer;
    private int sessionId = 0;
    private boolean muted = false;
    private final ArrayList<Integer> mutedStreams = new ArrayList<>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable unmuteTask = this::unmuteBeep;

    @PluginMethod
    public void start(final PluginCall call) {
        final String language = call.getString("language", "sv-SE");
        final boolean muteBeep = Boolean.TRUE.equals(call.getBoolean("muteBeep", false));
        final boolean preferOffline = Boolean.TRUE.equals(call.getBoolean("preferOffline", false));
        final int silenceMs = call.getInt("silenceMs", 6000);

        getBridge().executeOnMainThread(() -> {
            try {
                if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                    call.reject("unavailable");
                    return;
                }
                destroyRecognizer();
                final int id = ++sessionId;

                recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                recognizer.setRecognitionListener(new Listener(id));

                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language);
                i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
                i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, preferOffline);
                // Längre väntetid på tystnad (kan ignoreras av igenkännaren)
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, (long) silenceMs);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, (long) silenceMs);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 15000L);

                if (muteBeep) muteBeep();
                recognizer.startListening(i);
                call.resolve();
            } catch (Exception e) {
                unmuteBeep();
                call.reject("start failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            sessionId++;               // gör att sena callbacks från den gamla sessionen ignoreras
            destroyRecognizer();
            unmuteBeep();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        sessionId++;
        destroyRecognizer();
        unmuteBeep();
        super.handleOnDestroy();
    }

    /* ---------- hjälpmetoder (körs på huvudtråden) ---------- */

    private void destroyRecognizer() {
        if (recognizer == null) return;
        try {
            recognizer.setRecognitionListener(null);
            recognizer.cancel();
        } catch (Exception ignored) {
        }
        try {
            recognizer.destroy();
        } catch (Exception ignored) {
        }
        recognizer = null;
    }

    /** Tystar kort de strömmar som start-pipet kan spelas på. Återställs alltid efter 700 ms. */
    private void muteBeep() {
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            int[] streams = {AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_SYSTEM, AudioManager.STREAM_MUSIC};
            for (int s : streams) {
                try {
                    if (am.isStreamMute(s)) continue;          // användaren har redan tystat – rör inte
                    am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, 0);
                    mutedStreams.add(s);
                } catch (SecurityException ignored) {
                    // t.ex. "Stör ej" hindrar ändring av notisvolym
                }
            }
            muted = !mutedStreams.isEmpty();
            main.removeCallbacks(unmuteTask);
            main.postDelayed(unmuteTask, 700);                 // säkerhetsnät: aldrig kvar i tyst läge
        } catch (Exception ignored) {
        }
    }

    private void unmuteBeep() {
        main.removeCallbacks(unmuteTask);
        if (!muted) return;
        muted = false;
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                for (int s : mutedStreams) {
                    try {
                        am.adjustStreamVolume(s, AudioManager.ADJUST_UNMUTE, 0);
                    } catch (Exception ignored) {
                    }
                }
            }
        } catch (Exception ignored) {
        }
        mutedStreams.clear();
    }

    private void emitResult(String text) {
        JSObject o = new JSObject();
        o.put("text", text);
        notifyListeners("result", o);
    }

    private void emitEnded(String error) {
        JSObject o = new JSObject();
        if (error != null) o.put("error", error);
        notifyListeners("ended", o);
    }

    private static String firstText(Bundle b) {
        if (b == null) return null;
        ArrayList<String> list = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return (list != null && !list.isEmpty()) ? list.get(0) : null;
    }

    private static String mapError(int code) {
        switch (code) {
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
            case SpeechRecognizer.ERROR_CLIENT:
                return null;                                    // vanligt – barnet var tyst, starta om
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "not-allowed";
            case SpeechRecognizer.ERROR_AUDIO:
                return "audio-capture";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
            case SpeechRecognizer.ERROR_SERVER:
            case 10: // ERROR_TOO_MANY_REQUESTS
                return "network";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "busy";
            case 12: // ERROR_LANGUAGE_NOT_SUPPORTED
            case 13: // ERROR_LANGUAGE_UNAVAILABLE
                return "language-not-supported";
            default:
                return "other";
        }
    }

    private class Listener implements RecognitionListener {
        private final int id;
        private boolean ended = false;
        private String last = "";

        Listener(int id) {
            this.id = id;
        }

        private boolean stale() {
            return id != sessionId || ended;
        }

        private void end(String error) {
            if (stale()) return;
            ended = true;
            unmuteBeep();
            emitEnded(error);
            // Frigör igenkännaren – nästa session skapar en ny
            if (id == sessionId) {
                sessionId++;
                destroyRecognizer();
            }
        }

        @Override
        public void onReadyForSpeech(Bundle params) {
            if (stale()) return;
            main.removeCallbacks(unmuteTask);
            main.postDelayed(unmuteTask, 250);                  // pipet spelas just nu – lås upp strax efter
        }

        @Override
        public void onBeginningOfSpeech() {
            unmuteBeep();
        }

        @Override
        public void onRmsChanged(float rmsdB) {
        }

        @Override
        public void onBufferReceived(byte[] buffer) {
        }

        @Override
        public void onEndOfSpeech() {
        }

        @Override
        public void onPartialResults(Bundle partialResults) {
            if (stale()) return;
            String t = firstText(partialResults);
            if (t != null && !t.isEmpty() && !t.equals(last)) {
                last = t;
                emitResult(t);
            }
        }

        @Override
        public void onResults(Bundle results) {
            if (stale()) return;
            String t = firstText(results);
            if (t != null && !t.isEmpty() && !t.equals(last)) {
                last = t;
                emitResult(t);
            }
            end(null);
        }

        @Override
        public void onError(int error) {
            end(mapError(error));
        }

        @Override
        public void onEvent(int eventType, Bundle params) {
        }
    }
}
