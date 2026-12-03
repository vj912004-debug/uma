import { useAuth } from '../context/AuthContext';

export const useIsStaff = () => {
  const { currentUser, isAdmin } = useAuth();
  return Boolean(currentUser) && !isAdmin;
};
