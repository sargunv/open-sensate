pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "open-sensate"

include(":core", ":presentation", ":androidApp", ":iosApp", ":web", ":analysis")
