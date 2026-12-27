package nz.booboohome.frame;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Opens BooBooHome when the frame has started, even if something else is the home app. */
public class StartReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        context.startActivity(new Intent(context, FrameActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }
}
