plugins {
    kotlin("multiplatform")
    id("dev.nucleusframework.compose-swiftui")
}

kotlin {
    listOf(iosArm64(), iosSimulatorArm64()).forEach {
        it.binaries.framework {
            baseName = "Shared"
            binaryOption("bundleId", "dev.sargunv.sensate.shared")
            isStatic = true
        }
    }
    sourceSets.iosMain.dependencies {
        implementation(project(":presentation"))
        implementation("androidx.compose.runtime:runtime:1.12.0")
    }
}

composeSwiftUI {
    swiftOutputDir = layout.projectDirectory.dir("ComposeSwiftUI")
    frameworkName = "Shared"
}
