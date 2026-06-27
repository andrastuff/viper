// @/hooks/usePermission.ts
import { useAuthStore } from "@/store/useAuthStore";

export const usePermission = () => {
  const { permissions } = useAuthStore();

  const hasPermission = (permissionName: string | string[]) => {
    if (!permissions) return false;
    
    // Jika input berupa array (cek apakah punya salah satu permission)
    if (Array.isArray(permissionName)) {
      return permissionName.some((p) => permissions.includes(p));
    }
    
    // Jika input berupa string tunggal
    return permissions.includes(permissionName);
  };

  return { hasPermission };
};