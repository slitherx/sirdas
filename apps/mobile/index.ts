// Hermes'te crypto.getRandomValues sağlar; Sinyal SDK'sından ÖNCE yüklenmeli.
import 'react-native-get-random-values';
import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
