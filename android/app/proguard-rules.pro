# TAKBAIRESCUEPOC release rules. LiveKit, OkHttp, AndroidX and kotlinx ship their own consumer
# rules (WebRTC JNI, protobuf-lite fields, JNA, serialization); these are conservative extras.

-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod, SourceFile, LineNumberTable
-renamesourcefileattribute SourceFile

# WebRTC (prefixed livekit.org.webrtc): Java <-> native callbacks are looked up by name.
-keep class livekit.org.webrtc.** { *; }
-dontwarn livekit.org.webrtc.**

# LiveKit signalling protobuf (javalite reads message fields reflectively).
-keep class livekit.Livekit** { *; }
-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite { <fields>; }
-dontwarn com.google.protobuf.**

# LiveKit FFI (UniFFI over JNA).
-keep class uniffi.** { *; }
-keep class com.sun.jna.** { *; }
-dontwarn com.sun.jna.**
-dontwarn java.awt.**

# Audio routing helper used by LiveKit.
-keep class com.twilio.audioswitch.** { *; }

# kotlinx-serialization (LiveKit uses it internally).
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.json.** { kotlinx.serialization.KSerializer serializer(...); }
-keep,includedescriptorclasses class io.livekit.android.**$$serializer { *; }
-keepclasseswithmembers class io.livekit.android.** { kotlinx.serialization.KSerializer serializer(...); }

# OkHttp / Okio (platform probes).
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# App components declared in the manifest (service, accessibility service, receivers) and
# MediaSession callbacks. The manifest already keeps them; keep the app package whole for safety (small).
-keep class th.takbairescue.radio.** { *; }
-keep class * extends android.support.v4.media.session.MediaSessionCompat$Callback { *; }
