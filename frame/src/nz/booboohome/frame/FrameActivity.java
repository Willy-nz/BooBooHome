package nz.booboohome.frame;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.TextView;

/**
 * BooBooHome's kitchen screen, full screen on a photo frame. It shows one web page from the family's own server and nothing else.
 * Hold a finger in the top left corner for three seconds for its settings.
 */
public class FrameActivity extends Activity {
    private static final int[] TURNS = {
        ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
        ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE, ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT,
    };
    private static final long RETRY_MS = 10000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable load = this::load;
    private final Runnable menu = this::showMenu;
    private final Runnable save = new Runnable() {
        @Override
        public void run() {
            // Frames get switched off at the wall, so the link to BooBooHome is written down often.
            CookieManager.getInstance().flush();
            handler.postDelayed(this, 60000);
        }
    };
    private SharedPreferences settings;
    private WebView web;
    private TextView message;
    private boolean failed;
    private float downX;
    private float downY;
    private AlertDialog dialog;

    @Override
    @SuppressLint("SetJavaScriptEnabled") // the page is BooBooHome's own
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        settings = getSharedPreferences("frame", MODE_PRIVATE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#F5F3FD"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setOnLongClickListener(v -> true); // no text-selection bar on a wall
        web.setHapticFeedbackEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(true);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new Client());
        message = new TextView(this);
        message.setBackgroundColor(Color.parseColor("#F5F3FD"));
        message.setTextColor(Color.parseColor("#262340"));
        message.setTextSize(26);
        message.setGravity(Gravity.CENTER);
        message.setPadding(60, 60, 60, 60);
        message.setOnClickListener(v -> { if (address() == null) askAddress(); else load(); });
        FrameLayout both = new FrameLayout(this);
        both.addView(web);
        both.addView(message);
        setContentView(both);
        take(getIntent());
        turn();
        load();
        handler.postDelayed(save, 60000);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (take(intent)) load();
        turn();
    }

    /** Set-up from the computer: am start ... --es address http://192.168.1.20:8098 --ei turn 1. True if the address changed. */
    private boolean take(Intent intent) {
        if (intent == null) return false;
        if (intent.hasExtra("turn")) settings.edit().putInt("turn", intent.getIntExtra("turn", 0) & 3).apply();
        String given = tidy(intent.getStringExtra("address"));
        // Once it's set, only the menu on the frame changes it, so another app can't point it somewhere else.
        if (given == null || address() != null) return false;
        settings.edit().putString("address", given).apply();
        return true;
    }

    private String address() { return settings.getString("address", null); }

    /** "192.168.1.20" or a full address, as the kitchen screen's address; null if it isn't one. */
    static String tidy(String typed) {
        if (typed == null) return null;
        String t = typed.trim();
        if (t.isEmpty()) return null;
        if (!t.contains("://")) t = "http://" + t;
        Uri uri = Uri.parse(t);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        String host = uri.getHost();
        if (!(scheme.equals("http") || scheme.equals("https")) || host == null || !host.matches("[A-Za-z0-9.-]+")) return null;
        int port = uri.getPort() > 0 ? uri.getPort() : scheme.equals("http") ? 8098 : 443;
        return scheme + "://" + host.toLowerCase() + ":" + port;
    }

    private void turn() { setRequestedOrientation(TURNS[settings.getInt("turn", 0) & 3]); }

    private void load() {
        handler.removeCallbacks(load);
        failed = false;
        String address = address();
        if (address == null) say("BooBooHome\n\nTap here to type in the kitchen screen's address.\nIt's in the BooBooHome window on the server.");
        else web.loadUrl(address + "/screen");
    }

    private void say(String words) {
        message.setText(words);
        message.setVisibility(View.VISIBLE);
    }

    private void tryAgain() {
        failed = true;
        say("Can't reach BooBooHome.\n\nCheck the Wi-Fi, and that the server is on.\nIt keeps trying by itself.");
        handler.removeCallbacks(load);
        handler.postDelayed(load, RETRY_MS);
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            // Only BooBooHome, whatever a page asks for.
            Uri to = request.getUrl();
            return !(to.getScheme() + "://" + to.getAuthority()).equals(address());
        }
        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) tryAgain();
        }
        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame()) tryAgain();
        }
        @Override
        public void onPageFinished(WebView view, String url) {
            if (failed || address() == null) return;
            message.setVisibility(View.GONE);
            CookieManager.getInstance().flush();
        }
    }

    /* ---- Settings, on the frame itself ---- */
    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        float edge = 90 * getResources().getDisplayMetrics().density;
        float slop = 24 * getResources().getDisplayMetrics().density;
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = e.getX();
                downY = e.getY();
                if (downX < edge && downY < edge) handler.postDelayed(menu, 3000);
                break;
            case MotionEvent.ACTION_MOVE:
                if (Math.abs(e.getX() - downX) > slop || Math.abs(e.getY() - downY) > slop) handler.removeCallbacks(menu);
                break;
            default:
                handler.removeCallbacks(menu);
        }
        return super.dispatchTouchEvent(e);
    }

    private void show(AlertDialog.Builder builder) {
        if (isFinishing()) return;
        if (dialog != null) dialog.dismiss();
        dialog = builder.create();
        dialog.setOnDismissListener(d -> full());
        dialog.show();
    }

    private void showMenu() {
        show(new AlertDialog.Builder(this).setTitle("BooBooHome on this frame").setItems(new String[] {"Turn the picture", "Change the address", "Wi-Fi", "Android settings", "Reload"}, (d, which) -> {
            if (which == 0) {
                settings.edit().putInt("turn", (settings.getInt("turn", 0) + 1) & 3).apply();
                turn();
                handler.postDelayed(menu, 1200); // so it can be turned again until it's right
            } else if (which == 1) askAddress();
            else if (which == 2) open(Settings.ACTION_WIFI_SETTINGS);
            else if (which == 3) open(Settings.ACTION_SETTINGS);
            else load();
        }).setNegativeButton("Close", null));
    }

    private void open(String what) {
        try {
            startActivity(new Intent(what));
        } catch (ActivityNotFoundException e) {
            show(new AlertDialog.Builder(this).setMessage("This frame doesn't have that page.").setPositiveButton("OK", null));
        }
    }

    private void askAddress() {
        EditText box = new EditText(this);
        box.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        box.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_ACTION_DONE);
        box.setText(address() == null ? "http://192.168." : address());
        box.setSelection(box.length());
        show(new AlertDialog.Builder(this).setTitle("The kitchen screen's address").setMessage("In the BooBooHome window on the server, under Kitchen screen.").setView(box).setNegativeButton("Cancel", null).setPositiveButton("Save", (d, w) -> {
            String given = tidy(box.getText().toString());
            if (given == null) {
                show(new AlertDialog.Builder(this).setMessage("That doesn't look like an address. It's something like http://192.168.1.20:8098").setPositiveButton("Try again", (x, y) -> askAddress()));
                return;
            }
            settings.edit().putString("address", given).apply();
            load();
        }));
    }

    /* ---- Staying full screen ---- */
    private void full() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) full();
    }
    @Override
    public void onBackPressed() { /* there's nothing behind it */ }
    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (failed) load();
    }
    @Override
    protected void onPause() {
        CookieManager.getInstance().flush();
        web.onPause();
        super.onPause();
    }
    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (dialog != null) dialog.dismiss();
        web.destroy();
        super.onDestroy();
    }
}
