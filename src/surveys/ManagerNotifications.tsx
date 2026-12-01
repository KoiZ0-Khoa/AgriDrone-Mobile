import { useEffect, useRef, useState } from 'react'
import { router, useIsFocused } from 'expo-router'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AppState, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAuth } from '../auth/AuthProvider'
import { Button, DataError, Empty, ErrorNotice, Heading, Icon, Loading, Screen } from '../ui/components'
import { colors, fonts, ui } from '../ui/theme'
import { captureAttemptsKey } from './CaptureFlights'
import { dateTime, SurveyAccess } from './components'
import { getManagerNotifications, getUnreadCount, managerNotificationOrderId, markAllNotificationsRead, markNotificationRead, type ManagerNotification } from './managerNotificationApi'

const inboxKey = ['manager-notifications'] as const
const countKey = ['manager-notifications', 'unread-count'] as const
const pollInterval = 20_000

function useAppActive() {
  const [active, setActive] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive')
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'))
    return () => listener.remove()
  }, [])
  return active
}

export function ManagerNotificationMonitor() {
  const token = useAuth().session!.accessToken
  const active = useAppActive()
  const insets = useSafeAreaInsets()
  const previous = useRef<number | null>(null)
  const [banner, setBanner] = useState(0)
  const count = useQuery({ queryKey: countKey, queryFn: ({ signal }) => getUnreadCount(token, signal),
    enabled: active, staleTime: 0, refetchInterval: active ? pollInterval : false })
  useEffect(() => {
    const unread = count.data?.unreadCount
    if (unread == null) return
    if (previous.current !== null && unread > previous.current) setBanner(unread - previous.current)
    previous.current = unread
  }, [count.data])
  useEffect(() => {
    if (!banner) return
    const timeout = setTimeout(() => setBanner(0), 6500)
    return () => clearTimeout(timeout)
  }, [banner])
  if (!banner || !active) return null
  return <Pressable accessibilityRole="button" accessibilityLiveRegion="polite"
    style={[styles.banner, { top: insets.top + 8 }]} onPress={() => { setBanner(0); router.navigate('/manager/notifications') }}>
    <Icon name="notifications-outline" color={colors.ink} />
    <Text style={[ui.text, ui.grow]}>Có {banner} thông báo công việc mới</Text>
    <Icon name="chevron-forward" size={18} />
  </Pressable>
}

export function ManagerNotificationBell() {
  const token = useAuth().session!.accessToken
  const count = useQuery({ queryKey: countKey, queryFn: ({ signal }) => getUnreadCount(token, signal), enabled: false })
  const unread = count.isError ? null : count.data?.unreadCount
  return <Pressable accessibilityRole="button" accessibilityLabel={unread ? 'Thông báo, ' + unread + ' chưa đọc' : 'Thông báo'}
    onPress={() => router.push('/manager/notifications')} style={({ pressed }) => [styles.bell, pressed && ui.pressed]}>
    <Icon name="notifications-outline" color={colors.ink} />
    {unread ? <Text style={styles.badge}>{unread > 99 ? '99+' : unread}</Text> : null}
  </Pressable>
}

export function ManagerNotifications() {
  return <SurveyAccess manager><Inbox /></SurveyAccess>
}

function Inbox() {
  const token = useAuth().session!.accessToken
  const active = useAppActive()
  const focused = useIsFocused()
  const visible = active && focused
  const client = useQueryClient()
  const query = useInfiniteQuery({
    queryKey: [...inboxKey, 'list'], initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) => getManagerNotifications(token, pageParam, signal),
    getNextPageParam: lastPage => lastPage.nextCursor ?? undefined,
    enabled: visible, staleTime: 0, refetchInterval: visible ? pollInterval : false,
  })
  const rows = [...new Map(query.data?.pages.flatMap(page => page.items.map(item => [item.id, item] as const))).values()]
  const mark = useMutation({
    mutationFn: (item: ManagerNotification | null) => item === null
      ? markAllNotificationsRead(token)
      : item.isRead ? Promise.resolve() : markNotificationRead(token, item.id),
    onSuccess: (_, item) => {
      void client.invalidateQueries({ queryKey: inboxKey })
      const orderId = managerNotificationOrderId(item?.target ?? null)
      if (orderId) {
        void client.invalidateQueries({ queryKey: ['manager-order', orderId], refetchType: 'none' })
        void client.invalidateQueries({ queryKey: ['manager-orders'], refetchType: 'none' })
        void client.invalidateQueries({ queryKey: captureAttemptsKey(orderId), refetchType: 'none' })
        router.push({ pathname: '/manager/orders/[orderId]', params: { orderId } })
      }
    },
  })
  return <Screen refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => { void query.refetch() }} />}>
    <Heading title="Thông báo công việc" />
    {query.isPending ? <Loading /> : null}
    {query.isError && !query.data ? <DataError error={query.error} retry={() => { void query.refetch() }} /> : null}
    {query.isSuccess && !rows.length ? <Empty icon="notifications-outline" title="Chưa có thông báo" /> : null}
    {rows.length > 0 ? <Button title="Đánh dấu tất cả đã đọc" secondary disabled={mark.isPending} onPress={() => mark.mutate(null)} /> : null}
    <ErrorNotice error={mark.error ?? (query.data ? query.error : null)} />
    {rows.map(item => {
      const orderId = managerNotificationOrderId(item.target)
      return <View key={item.id} style={[ui.card, !item.isRead && styles.unread]}>
        <View style={ui.spread}><Text style={[ui.heading, ui.grow]}>{item.title}</Text>{item.isRead ? null : <Text style={styles.unreadLabel}>Chưa đọc</Text>}</View>
        <Text style={ui.text}>{item.message}</Text>
        <Text style={ui.muted}>{[item.farmName, dateTime(item.createdAt)].filter(Boolean).join(' · ')}</Text>
        {orderId || !item.isRead ? <Button title={orderId ? 'Mở đơn khảo sát' : 'Đánh dấu đã đọc'}
          disabled={mark.isPending} onPress={() => mark.mutate(item)} secondary={!orderId} /> : null}
      </View>
    })}
    {query.hasNextPage ? <Button title="Xem thêm" secondary loading={query.isFetchingNextPage} onPress={() => { void query.fetchNextPage() }} /> : null}
  </Screen>
}

const styles = StyleSheet.create({
  banner: { ...ui.row, position: 'absolute', right: 16, left: 16, zIndex: 50, elevation: 7, minHeight: 54,
    padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#9bb894', backgroundColor: colors.mintSoft },
  bell: { minWidth: 52, minHeight: 52, borderWidth: 1, borderColor: colors.border, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', right: -3, top: -4, minWidth: 19, textAlign: 'center', paddingHorizontal: 4,
    borderRadius: 12, backgroundColor: colors.danger, color: colors.white, fontFamily: fonts.bold, lineHeight: 19, fontSize: 11 },
  unread: { borderColor: '#9bb894', backgroundColor: colors.mintSoft },
  unreadLabel: { color: colors.ink, fontFamily: fonts.semibold, fontSize: 12 },
})
