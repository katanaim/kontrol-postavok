import { useEffect, useState } from 'react';
import { today } from '../dates';

/**
 * Сегодняшняя дата ('YYYY-MM-DD', местное время), которая сама меняется в полночь.
 * Экран, вызвавший хук, перерисовывается при смене даты: по таймеру к ближайшей полуночи
 * и при возвращении в приложение (телефон спал, вкладка была скрыта, окно без фокуса).
 */
export function useToday(): string {
  const [day, setDay] = useState(today);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => setDay((prev) => { const d = today(); return d === prev ? prev : d; });
    const schedule = () => {
      if (timer) clearTimeout(timer);
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
      // Не дольше часа: таймеры засыпают вместе с устройством, а часы и пояс могут смениться.
      const wait = Math.max(1000, Math.min(midnight.getTime() - now.getTime(), 60 * 60 * 1000));
      timer = setTimeout(() => { check(); schedule(); }, wait);
    };
    const wake = () => {
      if (document.visibilityState === 'hidden') return;
      check();
      schedule();
    };
    schedule();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('pageshow', wake);
    };
  }, []);
  return day;
}
