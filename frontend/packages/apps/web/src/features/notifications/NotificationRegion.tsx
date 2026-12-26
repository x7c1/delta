import { RegionFrame } from '../../reporting/RegionFrame';
import { useNotificationStore } from '../../store/notificationStore';
import { NotificationSnackbar } from './NotificationSnackbar';

/**
 * The notifications in their region of the screen. A crash shows nothing in
 * their place, and they are tried again when one comes or goes.
 */
export function NotificationRegion() {
  const notifications = useNotificationStore((state) => state.notifications);
  return (
    <RegionFrame
      name="region.notifications"
      resetKey={notifications}
      loading={null}
      crashed={() => null}
    >
      <NotificationSnackbar />
    </RegionFrame>
  );
}
