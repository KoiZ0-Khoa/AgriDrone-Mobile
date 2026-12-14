import * as Device from 'expo-device'
import { File } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import * as Location from 'expo-location'
import { Platform } from 'react-native'
import type { CapturedFieldLocation, CapturedFieldPhoto, FieldCheckinClientPlatform } from './fieldCheckinTypes'
import { sha256Bytes } from './sha256'

const COMPRESSION_STEPS = [
  { width: 1920, compress: 0.78 },
  { width: 1600, compress: 0.68 },
  { width: 1280, compress: 0.58 },
  { width: 1024, compress: 0.45 },
]

function detectImageType(uri: string, mimeType?: string | null): 'image/jpeg' | 'image/png' {
  const normalized = (mimeType ?? '').toLowerCase()
  if (normalized === 'image/png' || uri.toLowerCase().endsWith('.png')) return 'image/png'
  return 'image/jpeg'
}

async function inspectFile(uri: string): Promise<{ size: number; sha256: string }> {
  const file = new File(uri)
  const size = file.size
  let sha256 = ''
  try {
    sha256 = (await file.digest('SHA-256')).toLowerCase()
  } catch {
    const bytes = await file.bytes()
    sha256 = sha256Bytes(bytes)
  }
  return { size, sha256 }
}

/**
 * Chụp ảnh trực tiếp từ camera (tuyệt đối không mở thư viện ảnh),
 * tự động nén JPEG nếu vượt quá maxFileSizeBytes, sau đó tính SHA-256 trên đúng file sẽ upload.
 */
export async function captureFieldPhoto(maxFileSizeBytes: number): Promise<CapturedFieldPhoto | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync()
  if (!permission.granted) {
    throw new Error('Cần cấp quyền máy ảnh để chụp ảnh xác minh hiện trường.')
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 0.85,
    exif: false,
  })
  if (result.canceled || !result.assets?.[0]?.uri) return null

  const asset = result.assets[0]
  const deviceCapturedAt = new Date().toISOString()
  let currentUri = asset.uri
  let contentType = detectImageType(currentUri, asset.mimeType)
  let currentSize = new File(currentUri).size

  const targetBytes = Math.min(maxFileSizeBytes, 1_500_000)
  if (currentSize > targetBytes || (contentType !== 'image/jpeg' && contentType !== 'image/png')) {
    for (const step of COMPRESSION_STEPS) {
      const rendered = await ImageManipulator.manipulate(currentUri)
        .resize({ width: step.width })
        .renderAsync()
      const saved = await rendered.saveAsync({
        compress: step.compress,
        format: SaveFormat.JPEG,
      })
      currentUri = saved.uri
      contentType = 'image/jpeg'
      currentSize = new File(currentUri).size
      if (currentSize > 0 && currentSize <= targetBytes) break
    }
  }

  const { size, sha256 } = await inspectFile(currentUri)
  const extension = contentType === 'image/png' ? 'png' : 'jpg'
  return {
    uri: currentUri,
    name: `field-checkin-${Date.now()}.${extension}`,
    contentType,
    fileSizeBytes: size,
    sha256,
    deviceCapturedAt,
  }
}

export async function captureFieldLocation(): Promise<CapturedFieldLocation> {
  const permission = await Location.requestForegroundPermissionsAsync()
  if (!permission.granted) {
    throw new Error('Cần cấp quyền vị trí (GPS) để xác minh hiện trường.')
  }
  const position = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Highest,
  })
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    horizontalAccuracyMeters: position.coords.accuracy ?? 0,
    isMockLocationDetected: Boolean(position.mocked),
    capturedAt: new Date(position.timestamp || Date.now()).toISOString(),
  }
}

export function getFieldCheckinDeviceInfo(): { clientPlatform: FieldCheckinClientPlatform; deviceModel: string | null } {
  const clientPlatform: FieldCheckinClientPlatform = Platform.OS === 'ios' ? 'IOS' : 'ANDROID'
  const parts = [Device.brand, Device.modelName ?? Device.productName].filter((v): v is string => Boolean(v?.trim()))
  const deviceModel = parts.length ? parts.join(' ').slice(0, 120) : null
  return { clientPlatform, deviceModel }
}
