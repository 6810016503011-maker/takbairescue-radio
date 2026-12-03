package th.takbairescue.radio.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import th.takbairescue.radio.R

/**
 * Day / night like the web console's sun-moon button. Night (default) is the dark navy page with the
 * gold radio card from the reference screenshot; day is the web's light :root palette (navy card).
 */
object ThemeState {
    var night by mutableStateOf(true)
}

private fun pick(night: Long, day: Long) = Color(if (ThemeState.night) night else day)

// Web console palette (src/styles.css, .radio-night and :root), oklch converted to sRGB.
val WebBackground: Color get() = pick(0xFF091121, 0xFFF4F7FB)
val WebCard: Color get() = pick(0xFF151F32, 0xFFFFFFFF)
val WebForeground: Color get() = pick(0xFFE6ECF3, 0xFF0F182B)
val WebMuted: Color get() = pick(0xFF222B3D, 0xFFE6ECF3)
val WebMutedFg: Color get() = pick(0xFFA4AFBE, 0xFF505F74)
val WebBorder: Color get() = pick(0x1FFFFFFF, 0xFFD4DBE7)
val WebPrimary: Color get() = pick(0xFFC1A141, 0xFF1C294E)        // radio card: gold at night, navy by day
val WebOnPrimary: Color get() = pick(0xFF0F1932, 0xFFFBFCFE)      // text on the radio card
val WebSecondary: Color get() = pick(0xFF253045, 0xFFE4ECF5)      // "ปิดวิทยุ" button
val WebOnSecondary: Color get() = pick(0xFFE6ECF3, 0xFF1C294E)
val WebGold: Color get() = pick(0xFFD0AD42, 0xFFC1A141)
val WebOnGold: Color get() = pick(0xFF0F1932, 0xFF452E00)
val WebRed: Color get() = pick(0xFFD9544B, 0xFFBE2323)
val WebOnRed = Color(0xFFFBFCFE)
val WebGood: Color get() = pick(0xFF5ABB88, 0xFF008C53)
val WebWarning: Color get() = pick(0xFFE5A14B, 0xFFC8800D)
val WebNavBar: Color get() = pick(0xFF1B2436, 0xFFFFFFFF)

// Meter segment colors (same hex as the web).
val MeterGreen = Color(0xFF22C55E)
val MeterYellow = Color(0xFFFACC15)
val MeterOrange = Color(0xFFF97316)
val MeterRed = Color(0xFFEF4444)

// Older names still used by secondary screens.
val Navy: Color get() = WebGold
val Gold: Color get() = WebGold
val RescueRed: Color get() = WebRed
val MeterOff: Color get() = WebMuted

val NotoSansThai = FontFamily(
    Font(R.font.noto_sans_thai_400, FontWeight.Normal),
    Font(R.font.noto_sans_thai_600, FontWeight.SemiBold),
    Font(R.font.noto_sans_thai_700, FontWeight.Bold),
    Font(R.font.noto_sans_thai_800, FontWeight.ExtraBold),
)

private fun Typography.withFont(f: FontFamily): Typography {
    fun TextStyle.f() = copy(fontFamily = f)
    return copy(
        displayLarge = displayLarge.f(), displayMedium = displayMedium.f(), displaySmall = displaySmall.f(),
        headlineLarge = headlineLarge.f(), headlineMedium = headlineMedium.f(), headlineSmall = headlineSmall.f(),
        titleLarge = titleLarge.f(), titleMedium = titleMedium.f(), titleSmall = titleSmall.f(),
        bodyLarge = bodyLarge.f(), bodyMedium = bodyMedium.f(), bodySmall = bodySmall.f(),
        labelLarge = labelLarge.f(), labelMedium = labelMedium.f(), labelSmall = labelSmall.f(),
    )
}

@Composable
fun RadioTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = scheme(),
        typography = Typography().withFont(NotoSansThai),
        content = content,
    )
}

@Composable
private fun scheme() = if (ThemeState.night) darkColorScheme(
            primary = WebGold, onPrimary = WebOnGold,
            secondary = WebSecondary, onSecondary = WebOnSecondary,
            background = WebBackground, onBackground = WebForeground,
            surface = WebBackground, onSurface = WebForeground,
            surfaceVariant = WebCard, onSurfaceVariant = WebMutedFg,
            surfaceContainer = WebCard, surfaceContainerLow = WebCard, surfaceContainerHigh = WebMuted,
            surfaceContainerHighest = WebCard,
            outline = Color(0x33FFFFFF), outlineVariant = WebBorder,
            error = WebRed, onError = WebOnRed,
            tertiary = WebGood,
        ) else lightColorScheme(
            primary = WebGold, onPrimary = WebOnGold,
            secondary = WebSecondary, onSecondary = WebOnSecondary,
            background = WebBackground, onBackground = WebForeground,
            surface = WebBackground, onSurface = WebForeground,
            surfaceVariant = WebCard, onSurfaceVariant = WebMutedFg,
            surfaceContainer = WebCard, surfaceContainerLow = WebCard, surfaceContainerHigh = WebMuted,
            surfaceContainerHighest = WebCard,
            outline = WebBorder, outlineVariant = WebBorder,
            error = WebRed, onError = WebOnRed,
            tertiary = WebGood,
        )
