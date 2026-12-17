package com.voltatech.landlordhub;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;

/** Documents: hands a PDF (or a page of a signed copy) to the phone's own share screen, where the landlord can
 *  print it, save it or send it. The file is put in the app's private cache, and only the app chosen may read it. */
@CapacitorPlugin(name = "DocFiles")
public class DocFilesPlugin extends Plugin {
    @PluginMethod
    public void share(PluginCall call) {
        String name = call.getString("name", "document.pdf"), data = call.getString("data"), mime = call.getString("mime", "application/pdf");
        if (data == null || !("application/pdf".equals(mime) || "image/jpeg".equals(mime))) { call.reject("Nothing to share"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "documents");
            if (!dir.isDirectory() && !dir.mkdirs()) { call.reject("No room on this phone"); return; }
            // Files shared more than a day ago are no longer needed.
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) if (System.currentTimeMillis() - f.lastModified() > 864e5) f.delete();
            File file = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "-"));
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(Base64.decode(data, Base64.DEFAULT)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).putExtra(Intent.EXTRA_SUBJECT, name)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri(name, uri));
            // The other choice on the same screen: open it in a PDF reader or photo viewer, which can also print.
            Intent view = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, name).putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] { view });
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve(new JSObject());
        } catch (Exception e) {
            call.reject("Couldn't open the file", e);
        }
    }
}
