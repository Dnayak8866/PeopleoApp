import Toast from 'react-native-toast-message';

/**
 * Every toast in the app goes through these helpers. The look (themed card, icon, 2-line message) is defined once in
 * components/AppToast.tsx; do not call Toast.show or pass your own layout from a screen.
 * Keep titles short ("Saved") and messages to one sentence; errors stay a second longer so they can be read.
 */
export type ToastType = 'success' | 'error' | 'info' | 'warning';

const DURATION: Record<ToastType, number> = { success: 3000, info: 3000, warning: 4000, error: 4000 };

export const showToast = (type: ToastType, title: string, message?: string) => {
  Toast.show({
    type,
    text1: title,
    text2: message,
    position: 'top',
    visibilityTime: DURATION[type],
    autoHide: true,
  });
};

export const showSuccessToast = (title: string, message?: string) => showToast('success', title, message);
export const showErrorToast = (title: string, message?: string) => showToast('error', title, message);
export const showInfoToast = (title: string, message?: string) => showToast('info', title, message);
export const showWarningToast = (title: string, message?: string) => showToast('warning', title, message);
