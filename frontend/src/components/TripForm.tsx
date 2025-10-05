import React, { useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { MapPin, Package, Navigation, Clock } from 'lucide-react';

interface TripFormProps {
  onSubmit: (data: any) => void;
  isLoading: boolean;
  error?: string | null;
}

const TripForm: React.FC<TripFormProps> = ({ onSubmit, isLoading, error }) => {
  const [formData, setFormData] = useState({
    current_location: '',
    pickup: '',
    dropoff: '',
    cycle_hours: ''
  });

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(formData);
  };

  return (
    <Card className="border-0 shadow-none">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 text-2xl">
          <Navigation className="h-6 w-6 text-blue-600" />
          Plan Your Trip
        </CardTitle>
        <CardDescription>
          Enter your trip details to generate route and log book
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error && (
            <div className="mb-4 p-3 bg-red-100 border border-red-400 text-red-700 rounded">
            {error}
            </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Current Location */}
          <div className="space-y-2">
            <Label htmlFor="current_location" className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-blue-600" />
              Current Location
            </Label>
            <Input
              id="current_location"
              name="current_location"
              placeholder="Enter your current location"
              value={formData.current_location}
              onChange={handleChange}
              required
              className="h-12"
            />
          </div>

          {/* Pickup Location */}
          <div className="space-y-2">
            <Label htmlFor="pickup" className="flex items-center gap-2">
              <Package className="h-4 w-4 text-green-600" />
              Pickup Location
            </Label>
            <Input
              id="pickup"
              name="pickup"
              placeholder="Enter pickup address"
              value={formData.pickup}
              onChange={handleChange}
              required
              className="h-12"
            />
          </div>

          {/* Dropoff Location */}
          <div className="space-y-2">
            <Label htmlFor="dropoff" className="flex items-center gap-2">
              <Package className="h-4 w-4 text-red-600" />
              Dropoff Location
            </Label>
            <Input
              id="dropoff"
              name="dropoff"
              placeholder="Enter dropoff address"
              value={formData.dropoff}
              onChange={handleChange}
              required
              className="h-12"
            />
          </div>

          {/* Cycle Hours */}
          <div className="space-y-2">
            <Label htmlFor="cycle_hours" className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-orange-600" />
              Current Cycle Used (Hours)
            </Label>
            <Input
              id="cycle_hours"
              name="cycle_hours"
              type="number"
              placeholder="Enter hours used in current cycle"
              value={formData.cycle_hours}
              onChange={handleChange}
              required
              min="0"
              max="70"
              step="0.1"
              className="h-12"
            />
            <p className="text-sm text-gray-500">
              Property-carrying driver, 70hrs/8days cycle
            </p>
          </div>

          {/* Generate Button */}
          <Button 
            type="submit" 
            className="w-full h-12 text-lg bg-blue-600 hover:bg-blue-700"
            disabled={isLoading}
          >
            {isLoading ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                Generating Trip...
              </>
            ) : (
              <>
                Generate Trip Plan
              </>
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
};

export default TripForm;