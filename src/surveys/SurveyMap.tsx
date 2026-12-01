import { useMemo, useRef, useState, type ComponentRef } from 'react'
import { Stack } from 'expo-router'
import { Image } from 'expo-image'
import { PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
import { Button, Empty, Icon } from '../ui/components'
import { colors, fonts, ui } from '../ui/theme'
import { clampMapZoom, fitScale, frameCenter, imageFrame, mapFrame, moveSurveyCamera, parseBoundary, poleLabel, project, type MapPole, type MapTouch, type SurveyCamera, type SurveyMapData } from './publishedSurvey'

type Touch = { pageX: number; pageY: number }
function touchPosition(touches: readonly Touch[], fallback: Touch): MapTouch {
  const first = touches[0] ?? fallback
  const second = touches[1]
  if (!second) return { x: first.pageX, y: first.pageY, distance: 0 }
  return { x: (first.pageX + second.pageX) / 2, y: (first.pageY + second.pageY) / 2,
    distance: Math.hypot(first.pageX - second.pageX, first.pageY - second.pageY) }
}
const mapTouchStyle = Platform.OS === 'web' ? { touchAction: 'none' } as ViewStyle : undefined

type Props = {
  data: SurveyMapData; selectedId: string | null; onSelect: (id: string | null) => void
  focusId?: string | null; onEvidence?: (pole: MapPole) => void; onList?: () => void
  subtitle?: string; previewLoading?: boolean; reloadImage?: () => void
}
export function SurveyMap({ data, selectedId, onSelect, focusId, onEvidence, onList, subtitle, previewLoading, reloadImage }: Props) {
  const rings = useMemo(() => parseBoundary(data.boundary), [data.boundary])
  const photo = imageFrame(data.bounds)
  const markers = useMemo(() => [...data.poles].sort((a, b) => Number(!!a.findings.length) - Number(!!b.findings.length))
    .flatMap(pole => {
      const xy = project(pole.longitude, pole.latitude)
      return xy ? [{ ...xy, pole }] : []
    }), [data.poles])
  const frame = mapFrame([...(rings[0] ?? []), ...markers], photo)
  if (!frame) return <View style={ui.fill}><Empty title="Chưa có tọa độ để mở bản đồ" icon="map-outline" />
    {onList ? <Button title="Về danh sách trụ" secondary onPress={onList} /> : null}</View>
  return <MapViewport {...{ data, markers, frame, photo, rings, selectedId, onSelect, focusId, onEvidence, onList, subtitle, previewLoading, reloadImage }} />
}

type ViewportProps = Props & {
  markers: { x: number; y: number; pole: MapPole }[]
  frame: NonNullable<ReturnType<typeof mapFrame>>
  photo: ReturnType<typeof imageFrame>
  rings: ReturnType<typeof parseBoundary>
}
function MapViewport({ data, markers, frame, photo, rings, selectedId, onSelect, focusId, onEvidence, onList, subtitle, previewLoading, reloadImage }: ViewportProps) {
  const window = useWindowDimensions()
  const wide = window.width > window.height && window.width >= 580
  const center = frameCenter(frame)
  const focus = markers.find(item => item.pole.id === focusId)
  const [position, setPosition] = useState<SurveyCamera | null>(() => focus ? { x: focus.x, y: focus.y, zoom: 3 } : null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [landscape, setLandscape] = useState(false)
  const screenOptions = useMemo(() => ({ orientation: landscape ? 'landscape' as const : 'default' as const }), [landscape])
  const [failedImage, setFailedImage] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const camera = position ?? { ...center, zoom: 1 }
  const baseScale = fitScale(frame, size.width, size.height)
  const current = useRef({ camera, baseScale })
  current.current = { camera, baseScale }
  const viewportCenter = useRef({ x: 0, y: 0 })
  const canvas = useRef<ComponentRef<typeof View>>(null)
  const fingerStart = useRef<{ camera: SurveyCamera; touch: MapTouch } | null>(null)
  const gestures = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (event, state) =>
      event.nativeEvent.touches.length > 1 || Math.hypot(state.dx, state.dy) > 5,
    onPanResponderGrant: event => {
      fingerStart.current = { camera: current.current.camera, touch: touchPosition(event.nativeEvent.touches, event.nativeEvent) }
    },
    onPanResponderMove: event => {
      const touch = touchPosition(event.nativeEvent.touches, event.nativeEvent)
      const start = fingerStart.current
      if (!start || Boolean(start.touch.distance) !== Boolean(touch.distance)) {
        fingerStart.current = { camera: current.current.camera, touch }
        return
      }
      setPosition(moveSurveyCamera(start.camera, start.touch, touch, viewportCenter.current, current.current.baseScale))
    },
    onPanResponderRelease: () => { fingerStart.current = null },
    onPanResponderTerminate: () => { fingerStart.current = null },
  }), [])

  const scale = baseScale * camera.zoom
  const x = (value: number) => (value - camera.x) * scale + size.width / 2
  const y = (value: number) => (value - camera.y) * scale + size.height / 2
  const selected = data.poles.find(pole => pole.id === selectedId)
  const imageKey = (data.previewUrl ?? '') + ':' + attempt
  const showImage = !!photo && !!data.previewUrl && failedImage !== imageKey
  const outline = rings.map(ring => ring.map((p, index) => (index ? 'L' : 'M') + x(p.x) + ' ' + y(p.y)).join(' ') + ' Z').join(' ')
  function zoomBy(factor: number) { setPosition({ ...camera, zoom: clampMapZoom(camera.zoom * factor) }) }
  return <SafeAreaView edges={['left', 'right', 'bottom']} style={ui.fill}>
    <Stack.Screen options={screenOptions} />
    <View style={styles.toolbar}>
      {onList ? <Pressable accessibilityRole="button" onPress={onList} style={styles.toolbarAction}><Icon name="list-outline" size={18} /><Text style={styles.toolbarText}>Danh sách trụ</Text></Pressable>
        : <Text numberOfLines={1} style={[ui.muted, ui.grow]}>{subtitle ?? 'Bản đồ khảo sát'}</Text>}
      {Platform.OS !== 'web' ? <Pressable accessibilityRole="button" onPress={() => setLandscape(!landscape)} style={styles.toolbarAction}>
        <Icon name="phone-landscape-outline" size={18} /><Text style={styles.toolbarText}>{landscape ? 'Xoay tự động' : 'Xem ngang'}</Text>
      </Pressable> : null}
    </View>
    <View style={[styles.body, wide && styles.wide]}>
      <View ref={canvas} collapsable={false} style={[styles.canvas, mapTouchStyle]} onLayout={event => {
        const { width, height } = event.nativeEvent.layout
        setSize({ width, height })
        canvas.current?.measure((_x, _y, _width, _height, pageX, pageY) => {
          viewportCenter.current = { x: pageX + width / 2, y: pageY + height / 2 }
        })
      }} {...gestures.panHandlers}>
        {size.width > 0 && size.height > 0 ? <>
          {showImage && photo ? <Image key={imageKey} source={data.previewUrl!} cachePolicy="none" contentFit="fill" accessible={false}
            pointerEvents="none" onError={() => setFailedImage(imageKey)}
            style={{ position: 'absolute', left: x(photo.left), top: y(photo.top), width: (photo.right - photo.left) * scale, height: (photo.bottom - photo.top) * scale }} /> : null}
          {outline ? <View pointerEvents="none" style={StyleSheet.absoluteFill}><Svg width={size.width} height={size.height}>
            <Path d={outline} fill={showImage ? 'transparent' : '#d9ead4'} fillRule="evenodd" stroke="#126749" strokeWidth={2} />
          </Svg></View> : null}
          {markers.map(({ x: px, y: py, pole }) => {
            const left = x(px), top = y(py), flagged = pole.findings.length > 0, active = selectedId === pole.id
            if (left < -20 || left > size.width + 20 || top < -20 || top > size.height + 20) return null
            return <Pressable key={pole.id} accessibilityRole="button" accessibilityState={{ selected: active }}
              accessibilityLabel={poleLabel(pole) + (flagged ? ', cần kiểm tra' : '')}
              onPress={() => onSelect(pole.id)}
              style={[styles.marker, { left: left - 16, top: top - 16, zIndex: active ? 3 : flagged ? 2 : 1 }]}>
              <View style={[styles.dot, flagged && styles.flagged, active && styles.selected]}>
                {flagged ? <Text style={styles.exclamation}>!</Text> : null}
              </View>
            </Pressable>
          })}
        </> : null}
        <View style={styles.controls}>
          <MapButton icon="add" label="Phóng to" disabled={camera.zoom >= 48} action={() => zoomBy(1.6)} />
          <MapButton icon="remove" label="Thu nhỏ" disabled={camera.zoom <= 0.7} action={() => zoomBy(1 / 1.6)} />
          <MapButton icon="locate-outline" label="Về khu vườn" action={() => setPosition(null)} />
        </View>
        {!showImage ? <View style={styles.imageMessage}><Text style={ui.muted}>{previewLoading ? 'Đang tải ảnh drone…' : 'Chưa tải được ảnh drone'}</Text>
          {!previewLoading && reloadImage ? <Pressable accessibilityRole="button" onPress={() => { setAttempt(value => value + 1); reloadImage() }}><Text style={ui.link}>Tải lại ảnh</Text></Pressable> : null}
        </View> : null}
      </View>
      <ScrollView style={[styles.panel, wide && styles.sidePanel]} contentContainerStyle={styles.panelContent}>
        {selected ? <>
          <View style={ui.spread}><Text style={[ui.heading, ui.grow]}>{poleLabel(selected)}</Text><MapButton icon="close" label="Bỏ chọn trụ" action={() => onSelect(null)} /></View>
          {selected.findings.length ? <Text style={styles.suspected}>{selected.findings.join(' · ')}</Text> : null}
          {selected.images.length && onEvidence ? <Button title="Xem ảnh" icon="image-outline" onPress={() => onEvidence(selected)} />
            : selected.findings.length ? <Text style={ui.muted}>Trụ này chưa có ảnh minh chứng được phát hành.</Text> : null}
        </> : <Text style={ui.muted}>Chạm vào trụ để xem vị trí{onList ? ' và ảnh minh chứng' : ''}.</Text>}
      </ScrollView>
    </View>
  </SafeAreaView>
}

function MapButton({ icon, label, action, disabled }: { icon: 'add' | 'remove' | 'locate-outline' | 'close'; label: string; action: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} onPress={action} disabled={disabled}
    style={({ pressed }) => [styles.mapButton, (pressed || disabled) && ui.pressed]}><Icon name={icon} color={colors.ink} /></Pressable>
}
const styles = StyleSheet.create({
  toolbar: { ...ui.spread, paddingHorizontal: 12, minHeight: 52, borderBottomWidth: 1, borderColor: colors.border },
  toolbarAction: { ...ui.row, minHeight: 48, gap: 6, paddingHorizontal: 4 },
  toolbarText: { color: colors.ink, fontFamily: fonts.semibold, fontSize: 14 },
  body: { flex: 1 },
  wide: { flexDirection: 'row' },
  canvas: { flex: 1, backgroundColor: '#eff4eb', overflow: 'hidden' },
  controls: { position: 'absolute', right: 12, top: 12, gap: 6, zIndex: 5 },
  mapButton: { minWidth: 46, minHeight: 46, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.white },
  marker: { position: 'absolute', width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 12, height: 12, borderRadius: 10, borderWidth: 2, borderColor: colors.white, backgroundColor: '#126749', alignItems: 'center', justifyContent: 'center' },
  flagged: { width: 22, height: 22, borderRadius: 12, backgroundColor: colors.danger },
  selected: { borderColor: '#163b69', borderWidth: 3, width: 25, height: 25, borderRadius: 14 },
  exclamation: { fontFamily: fonts.bold, lineHeight: 16, fontSize: 14, color: colors.white },
  panel: { flexGrow: 0, maxHeight: '39%', borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  sidePanel: { width: '32%', maxWidth: 320, maxHeight: '100%', borderTopWidth: 0, borderLeftWidth: 1 },
  panelContent: { padding: 12, gap: 8 },
  suspected: { ...ui.text, color: colors.danger, fontFamily: fonts.semibold },
  imageMessage: { position: 'absolute', bottom: 10, left: 10, borderRadius: 8, padding: 8, gap: 2, backgroundColor: colors.white, zIndex: 5 },
})
