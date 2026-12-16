import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:crypto/crypto.dart';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

String venuePhotoFingerprint(Uint8List bytes) => sha256.convert(bytes).toString();

/// Compare selected photos with each other and with saved, recompressed images.
class ActivityPhotoSelection {
  final _hashes = <String>{};
  final _previews = <Uint8List>[];

  Future<bool> isDuplicate(Uint8List bytes, {bool saved = false}) async {
    final hash = venuePhotoFingerprint(bytes);
    if (_hashes.contains(hash)) return true;
    if (!saved) _hashes.add(hash);
    final preview = await _preview(bytes);
    if (preview == null || preview.length != 16 * 16 * 4) return false;
    for (final other in _previews) {
      var error = 0;
      // Allow minor JPEG noise in the three RGB channels.
      const limit = 16 * 16 * 3 * 6 * 6;
      for (var i = 0; i < preview.length && error <= limit; i++) {
        final delta = preview[i] - other[i];
        error += delta * delta;
      }
      if (error <= limit) return true;
    }
    if (!saved) _previews.add(preview);
    return false;
  }

  Future<Uint8List?> _preview(Uint8List bytes) async {
    ui.Codec? codec;
    ui.Image? image;
    try {
      codec = await ui.instantiateImageCodec(bytes, targetWidth: 16, targetHeight: 16);
      image = (await codec.getNextFrame()).image;
      final pixels = await image.toByteData();
      return pixels?.buffer.asUint8List();
    } on Exception {
      // Formats unavailable on this device still get hash and server checks.
      return null;
    } finally {
      image?.dispose();
      codec?.dispose();
    }
  }
}

bool matchesVenuePhoto(Uint8List candidate, Iterable<Uint8List> photos) =>
    photos.any((photo) => listEquals(candidate, photo));

Future<bool> containsVenuePhoto(
  Uint8List candidate, {
  required Iterable<XFile> selectedPhotos,
  Iterable<Uint8List> processedPhotos = const [],
}) async {
  if (matchesVenuePhoto(candidate, processedPhotos)) return true;
  for (final photo in selectedPhotos) {
    try {
      if (await photo.length() == candidate.length &&
          listEquals(candidate, await photo.readAsBytes())) {
        return true;
      }
    } catch (_) {
      // Existing previews remain comparable if a source file is unavailable.
    }
  }
  return false;
}

Future<void> showDuplicateVenuePhotoDialog(BuildContext context) =>
    showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Photo already added'),
        content: const Text(
          'You can’t upload the same photo twice. Please choose a different photo.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: const Text('OK'),
          ),
        ],
      ),
    );
