import { Link, Stack } from 'expo-router';
import { Text, View } from 'react-native';

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ title: 'Not found', headerShown: true }} />
      <View className="flex-1 items-center justify-center gap-3 bg-background px-8">
        <Text className="font-bold text-[20px] text-foreground">This screen doesn’t exist.</Text>
        <Link href="/" className="text-[16px] text-accent">Go to the map</Link>
      </View>
    </>
  );
}
