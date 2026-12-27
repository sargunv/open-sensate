plugins {
    kotlin("multiplatform")
    kotlin("plugin.compose")
    id("com.android.kotlin.multiplatform.library")
}

kotlin {
    android {
        namespace = "dev.sargunv.sensate.presentation"
        compileSdk = 37
        minSdk = 26
    }
    iosArm64()
    iosSimulatorArm64()
    @OptIn(org.jetbrains.kotlin.gradle.ExperimentalWasmDsl::class) wasmJs { browser() }

    sourceSets.commonMain.dependencies {
        api(project(":core"))
        api("androidx.compose.runtime:runtime:1.12.0")
    }
}
