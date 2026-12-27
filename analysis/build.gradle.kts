plugins { kotlin("multiplatform") }

kotlin {
    @OptIn(org.jetbrains.kotlin.gradle.ExperimentalWasmDsl::class)
    wasmJs {
        browser { commonWebpackConfig { outputFileName = "analysis.js" } }
        binaries.executable()
    }
    sourceSets.wasmJsMain.dependencies { implementation(project(":core")) }
}
