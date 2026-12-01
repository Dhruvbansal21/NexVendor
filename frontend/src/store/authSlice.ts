import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export interface SavedAddress {
  id: string;
  label: string;
  fullName: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'customer' | 'vendor' | 'admin';
  phone?: string;
  addresses?: SavedAddress[];
  createdAt?: string;
}

interface AuthState {
  token: string | null;
  user: User | null;
}

const initialToken = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
const initialUserJson = typeof window !== 'undefined' ? localStorage.getItem('user') : null;
let initialUser: User | null = null;
try {
  initialUser = initialUserJson ? JSON.parse(initialUserJson) : null;
} catch (e) {
  initialUser = null;
}

const initialState: AuthState = {
  token: initialToken,
  user: initialUser
};

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setCredentials: (
      state,
      action: PayloadAction<{ token: string; user: User }>
    ) => {
      state.token = action.payload.token;
      state.user = action.payload.user;
      localStorage.setItem('token', action.payload.token);
      localStorage.setItem('user', JSON.stringify(action.payload.user));
    },
    updateUser: (state, action: PayloadAction<User>) => {
      state.user = action.payload;
      localStorage.setItem('user', JSON.stringify(action.payload));
    },
    logout: (state) => {
      state.token = null;
      state.user = null;
      localStorage.removeItem('token');
      localStorage.removeItem('user');
    }
  }
});

export const { setCredentials, updateUser, logout } = authSlice.actions;
export default authSlice.reducer;
