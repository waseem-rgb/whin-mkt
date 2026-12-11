// WHIN-MKT CDP SDK for Android (M21-02). A plain Kotlin/JVM library (no Android APIs in the core),
// so it builds with `gradle build` once the Kotlin plugin can be downloaded; an Android app adds it
// as a module and passes SharedPreferences through WhinStorage.
plugins {
    kotlin("jvm") version "2.1.0"
}

repositories { mavenCentral() }

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.9.0")
    testImplementation(kotlin("test"))
}

kotlin { jvmToolchain(17) }
