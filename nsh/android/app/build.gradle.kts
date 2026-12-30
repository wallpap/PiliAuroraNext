plugins {
    id("com.android.application") version "9.2.1"
}

android {
    namespace = "com.wallpap.piliauroranext.nshpreview"
    compileSdk = 37
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.wallpap.piliauroranext.nshpreview"
        minSdk = 33
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        ndk { abiFilters += providers.gradleProperty("previewAbi").getOrElse("arm64-v8a") }
    }

    buildTypes.named("release") {
        // This independent preview is installed with a local testing key.
        signingConfig = signingConfigs.getByName("debug")
        isMinifyEnabled = true
        proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    }

    sourceSets.named("main") {
        assets.srcDir(providers.gradleProperty("previewAssets").get())
        providers.gradleProperty("playbackFixture").orNull?.let { assets.srcDir(it) }
        jniLibs.srcDir(providers.gradleProperty("previewJni").get())
    }
}

dependencies {
    implementation(files(providers.gradleProperty("nshAar").get()))
    implementation("androidx.media3:media3-exoplayer:1.11.0")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
}

dependencyLocking {
    lockAllConfigurations()
}
