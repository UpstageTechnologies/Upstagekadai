package com.myshopapp

import android.location.Address
import android.location.Geocoder
import android.os.Build
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.Locale
import java.util.concurrent.Executors

class LocationGeocoderModule(
    private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

    private val executor = Executors.newSingleThreadExecutor()

    override fun getName(): String = "LocationGeocoder"

    private fun cleanDistrict(value: String?): String {
        return (value ?: "").replace(Regex("\\s+District$", RegexOption.IGNORE_CASE), "").trim()
    }

    private fun isUsefulAreaCandidate(
        candidate: String?,
        locality: String,
        postalCode: String
    ): Boolean {
        val clean = (candidate ?: "").trim()
        if (clean.isEmpty()) return false
        if (clean.equals(locality, ignoreCase = true)) return false
        if (postalCode.isNotEmpty() && clean.equals(postalCode, ignoreCase = true)) return false
        if (clean.equals("Unnamed Road", ignoreCase = true)) return false
        // Skip pure house numbers (e.g., "12", "45A", "12/3") and Google Plus Codes (e.g., "9W39+VR")
        if (Regex("^[0-9/\\-A-Za-z]{1,6}$").matches(clean) && clean.any { it.isDigit() }) return false
        if (Regex("^[23456789CFGHJMPQRVWX]{4,8}\\+[23456789CFGHJMPQRVWX]{2,4}$", RegexOption.IGNORE_CASE).matches(clean)) {
            return false
        }
        return true
    }

    private fun extractAreaFromAddressLine(
        addressLine: String,
        locality: String,
        postalCode: String
    ): String {
        if (addressLine.isBlank()) return ""
        val parts = addressLine.split(",").map { it.trim() }.filter { it.isNotEmpty() }
        // Only inspect segments strictly BEFORE locality so we never grab town/district/state
        val localityIdx = parts.indexOfFirst { it.equals(locality, ignoreCase = true) }
        if (localityIdx > 0) {
            for (i in (localityIdx - 1) downTo 0) {
                val seg = parts[i]
                if (isUsefulAreaCandidate(seg, locality, postalCode)) {
                    return seg
                }
            }
        }
        return ""
    }

    private fun buildResultMap(addresses: List<Address>): com.facebook.react.bridge.WritableMap {
        val country = addresses.firstNotNullOfOrNull { it.countryName?.trim()?.takeIf { s -> s.isNotEmpty() } } ?: ""
        val countryCode = addresses.firstNotNullOfOrNull { it.countryCode?.trim()?.takeIf { s -> s.isNotEmpty() } }?.uppercase() ?: ""
        val state = addresses.firstNotNullOfOrNull { it.adminArea?.trim()?.takeIf { s -> s.isNotEmpty() } } ?: ""
        val rawDistrict = addresses.firstNotNullOfOrNull { it.subAdminArea?.trim()?.takeIf { s -> s.isNotEmpty() } } ?: ""
        val district = cleanDistrict(rawDistrict)
        val locality = addresses.firstNotNullOfOrNull { it.locality?.trim()?.takeIf { s -> s.isNotEmpty() } } ?: ""
        val postalCode = addresses.firstNotNullOfOrNull { it.postalCode?.trim()?.takeIf { s -> s.isNotEmpty() } } ?: ""
        val addressLine = addresses.firstOrNull()?.getAddressLine(0)?.trim() ?: ""

        val subLocality = addresses.firstNotNullOfOrNull { addr ->
            addr.subLocality?.trim()?.takeIf { isUsefulAreaCandidate(it, locality, postalCode) }
        } ?: ""

        val thoroughfare = addresses.firstNotNullOfOrNull { addr ->
            addr.thoroughfare?.trim()?.takeIf { isUsefulAreaCandidate(it, locality, postalCode) }
        } ?: ""

        val featureName = addresses.firstNotNullOfOrNull { addr ->
            addr.featureName?.trim()?.takeIf { isUsefulAreaCandidate(it, locality, postalCode) }
        } ?: ""

        val lineArea = extractAreaFromAddressLine(
            addressLine = addressLine,
            locality = locality,
            postalCode = postalCode
        )

        val area = thoroughfare
            .ifEmpty { subLocality }
            .ifEmpty { lineArea }
            .ifEmpty { featureName }

        val map = Arguments.createMap()
        map.putString("country", country)
        map.putString("countryCode", countryCode)
        map.putString("state", state)
        map.putString("district", district)
        map.putString("city", locality)
        map.putString("area", area)
        map.putString("subLocality", subLocality)
        map.putString("thoroughfare", thoroughfare)
        map.putString("featureName", featureName)
        map.putString("postalCode", postalCode)
        map.putString("displayName", addressLine)
        return map
    }

    @ReactMethod
    fun reverseGeocode(latitude: Double, longitude: Double, promise: Promise) {
        if (!Geocoder.isPresent()) {
            promise.reject("GEOCODER_UNAVAILABLE", "Android Geocoder service is not available on this device.")
            return
        }

        val geocoder = Geocoder(reactContext, Locale.ENGLISH)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                geocoder.getFromLocation(
                    latitude,
                    longitude,
                    5,
                    object : Geocoder.GeocodeListener {
                        override fun onGeocode(addresses: MutableList<Address>) {
                            if (addresses.isEmpty()) {
                                promise.reject("NO_ADDRESS", "No address found for coordinates.")
                                return
                            }
                            promise.resolve(buildResultMap(addresses))
                        }

                        override fun onError(errorMessage: String?) {
                            promise.reject("GEOCODE_ERROR", errorMessage ?: "Failed to reverse geocode coordinates.")
                        }
                    }
                )
            } catch (e: Exception) {
                promise.reject("GEOCODE_ERROR", e.message ?: "Failed to reverse geocode coordinates.", e)
            }
        } else {
            executor.execute {
                try {
                    @Suppress("DEPRECATION")
                    val addresses = geocoder.getFromLocation(latitude, longitude, 5)
                    if (addresses.isNullOrEmpty()) {
                        promise.reject("NO_ADDRESS", "No address found for coordinates.")
                        return@execute
                    }
                    promise.resolve(buildResultMap(addresses))
                } catch (e: Exception) {
                    promise.reject("GEOCODE_ERROR", e.message ?: "Failed to reverse geocode coordinates.", e)
                }
            }
        }
    }

    override fun invalidate() {
        executor.shutdownNow()
        super.invalidate()
    }
}
