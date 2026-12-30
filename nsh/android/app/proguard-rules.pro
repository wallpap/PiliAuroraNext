# Rust binds the profile entry points and vault callbacks by their JNI names.
-keepclasseswithmembernames class com.wallpap.piliauroranext.nshpreview.** {
    native <methods>;
}
-keepclassmembers class com.wallpap.piliauroranext.nshpreview.ProfileHost$Vault {
    public byte[] read();
    public void write(byte[]);
}
-keepclassmembers class com.wallpap.piliauroranext.nshpreview.DownloadTree {
    public java.lang.String scan();
}

# ML Kit discovers these registrars by name from the merged manifest and
# instantiates them reflectively. Its bundled rule keeps only the classes.
-keep class com.google.mlkit.** implements com.google.firebase.components.ComponentRegistrar {
    public <init>();
}
