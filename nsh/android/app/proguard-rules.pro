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
