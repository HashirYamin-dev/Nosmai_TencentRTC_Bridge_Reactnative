# Tencent RTC (LiteAV): JNI and reflection.
-keep class com.tencent.** { *; }
-dontwarn com.tencent.**
# Nosmai calls back from native code.
-keep class com.nosmai.** { *; }
-dontwarn com.nosmai.**
-keepclasseswithmembernames class * { native <methods>; }
