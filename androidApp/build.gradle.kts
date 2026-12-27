plugins {
    id("com.android.application")
    kotlin("plugin.compose")
}

android {
    namespace = "dev.sargunv.sensate"
    compileSdk = 37
    defaultConfig {
        minSdk = 26
        targetSdk = 37
        versionCode = System.getenv("OPEN_SENSATE_VERSION_CODE")?.toInt() ?: 1
        versionName = System.getenv("OPEN_SENSATE_VERSION_NAME") ?: "0.1.0"
    }
    System.getenv("OPEN_SENSATE_KEYSTORE")?.let { path ->
        val signing =
            signingConfigs.create("release") {
                storeFile = file(path)
                storePassword = System.getenv("OPEN_SENSATE_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("OPEN_SENSATE_KEY_ALIAS")
                keyPassword = System.getenv("OPEN_SENSATE_KEY_PASSWORD")
            }
        buildTypes.getByName("release").signingConfig = signing
    }
    buildFeatures { compose = true }
    sourceSets["main"].assets.directories.add("../src/generated")
}

dependencies {
    implementation(project(":presentation"))
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.compose.material:material-icons-core:1.7.8")
    implementation("androidx.compose.material3:material3:1.5.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
}
