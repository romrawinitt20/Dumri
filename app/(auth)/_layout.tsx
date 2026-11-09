import { Stack } from 'expo-router';

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerBackTitle: 'กลับ',
        headerTintColor: '#E11D48',
        headerTitleStyle: {
          fontWeight: '700',
        },
      }}
    >
      <Stack.Screen
        name="login"
        options={{
          title: 'เข้าสู่ระบบ',
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="verify-otp"
        options={{
          title: 'ยืนยันรหัส OTP',
        }}
      />
      <Stack.Screen
        name="register"
        options={{
          title: 'สร้างโปรไฟล์ใหม่',
        }}
      />
    </Stack>
  );
}
