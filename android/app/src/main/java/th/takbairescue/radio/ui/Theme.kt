package th.takbairescue.radio.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val Navy = Color(0xFF1F2A6B)
val Gold = Color(0xFFF4C430)
val RescueRed = Color(0xFFC62828)
val MeterGreen = Color(0xFF2E7D32)
val MeterYellow = Color(0xFFF9A825)
val MeterOrange = Color(0xFFEF6C00)
val MeterRed = Color(0xFFC62828)
val MeterOff = Color(0xFFE0E0E0)

@Composable
fun RadioTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = lightColorScheme(primary = Navy, secondary = Gold, error = RescueRed, tertiary = MeterGreen),
        content = content,
    )
}
