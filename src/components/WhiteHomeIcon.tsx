import React from 'react';
import { Image, ImageStyle, StyleProp } from 'react-native';

const HOME_WHITE_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABtElEQVR4nO2aWw2DQBREkYAEJCABCZWABCTUSSVUAhIqoRIqYZsmuylJS7v3xezCnWR+ycz52OHVhBCaIxseAG14ALThAdCGB0AbHgBteAC04QHQhgdAGx4AbXgAtNEBxhDC5agApvDWC0J7JACX8KkbAsLWxV8Fr1/KLyH0ewXQxoL/9NgSwlbl+1iMonEvAAZG+aSpdgAjs/hSpjNpWf6sUD7parUQVuW/zZxUJjOpXTz3pOdKfSE0y3fG5ZcQhtIAcGZOKpWZ1Ch/ApRPOqMBaMycVKKZlJS3OOm5Yi8Ep3hbWPmkWzyITQFYz5xU5JmklO8LL5/0iAezKgDEzEmVNZO5AIYVl6JpJd/fg1GyAg269ULsO0MH4AAcgANAAJjjTA1xYk/Cu8uqAPzaZ+79RjUAcm5OOBCqADATrkt9oVoFAMobnG6PAKghdweAeu3ZATgAB+AAHIADcABFA6C8JbYEwP5sLgVAeYS1AnCXdJAC6AhPblYAsr8BWABo4uNrTlhtAHdpeS0AS699P+AcUv2Pa6n9KqMNoDrDA6AND4A2PADa8ABowwOgDQ+ANjwA2k+nFwFHpENYTwAAAABJRU5ErkJggg==';

export interface WhiteHomeIconProps {
  size?: number;
  color?: string;
  style?: StyleProp<ImageStyle>;
}

export function WhiteHomeIcon({ size = 18, color = '#FFFFFF', style }: WhiteHomeIconProps) {
  return (
    <Image
      source={{ uri: HOME_WHITE_URI }}
      style={[
        {
          width: size,
          height: size,
          tintColor: color,
        },
        style,
      ]}
      resizeMode="contain"
    />
  );
}

export default WhiteHomeIcon;
