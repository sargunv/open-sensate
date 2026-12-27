plugins {
    kotlin("multiplatform")
    kotlin("plugin.compose")
}

kotlin {
    @OptIn(org.jetbrains.kotlin.gradle.ExperimentalWasmDsl::class)
    wasmJs {
        browser {
            commonWebpackConfig {
                outputFileName = "app.js"
                cssSupport { enabled.set(true) }
            }
        }
        binaries.executable()
    }
    sourceSets.wasmJsMain {
        resources.srcDir(rootProject.file("src/generated"))
        dependencies {
            implementation(project(":presentation"))
            implementation("dev.kilua:kilua:0.0.36")
        }
    }
}

tasks.register<Sync>("pages") {
    dependsOn("wasmJsBrowserDistribution", ":analysis:wasmJsBrowserDistribution")
    from(layout.buildDirectory.dir("dist/wasmJs/productionExecutable"))
    from(project(":analysis").layout.buildDirectory.dir("dist/wasmJs/productionExecutable")) {
        into("analysis")
    }
    into(rootProject.layout.projectDirectory.dir("dist"))
    exclude("*.map")
}
