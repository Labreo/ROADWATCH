import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Button } from 'heroui-native';
import { X } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { rpc } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import type { StaffMe } from '@/lib/types';

/**
 * Sign-in for road engineers. Accounts are made by an administrator in Supabase and
 * linked to their authority in public.staff; there is no sign-up here. Signing out
 * returns the phone to the quiet citizen account.
 */
export default function StaffSignIn() {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (e) {
      setBusy(false);
      setError(/invalid/i.test(e.message) ? 'Email or password is wrong.' : e.message);
      return;
    }
    const me = await rpc<StaffMe | null>('my_staff').catch(() => null);
    if (!me) {
      await supabase.auth.signOut();
      setBusy(false);
      setError('This account is not on any authority’s staff list. Ask your administrator.');
      return;
    }
    await queryClient.invalidateQueries();
    setBusy(false);
    router.replace('/staff');
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }} className="flex-1 bg-background">
      <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
        <Text className="font-bold text-[24px] text-foreground">Staff sign-in</Text>
        <Pressable accessibilityLabel="Close" onPress={() => router.back()} className="h-9 w-9 items-center justify-center rounded-full bg-surface">
          <X size={18} color="#8C93A3" />
        </Pressable>
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 gap-3 px-4 pt-4">
        <Text className="px-1 text-[15px] leading-[21px] text-muted">
          For road engineers of a municipal council or the PWD. You’ll see open reports in your area, most urgent first, and can post repair photos stage by stage.
        </Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          placeholder="Work email"
          placeholderTextColor="#8C93A3"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="username"
          className="rounded-2xl bg-surface px-4 py-3.5 text-[16px] text-foreground"
        />
        <TextInput
          value={password}
          onChangeText={setPassword}
          placeholder="Password"
          placeholderTextColor="#8C93A3"
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          className="rounded-2xl bg-surface px-4 py-3.5 text-[16px] text-foreground"
        />
        {error ? <Text role="alert" className="px-1 text-[14px] text-hazard">{error}</Text> : null}
        <Button onPress={signIn} isDisabled={busy || !email.trim() || !password}>
          <Button.Label>{busy ? 'Signing in…' : 'Sign in'}</Button.Label>
        </Button>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
