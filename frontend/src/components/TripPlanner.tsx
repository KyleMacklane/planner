import React, { useState } from 'react';
import { Truck } from 'lucide-react';
import TripForm from './TripForm';
import LogBook from './LogBook';
import RouteMap from './InteractiveMap';

interface TripData {
  current_location: string;
  pickup: string;
  dropoff: string;
  cycle_hours: string;
  distance_km?: number;
  duration_hr?: number;
  timeline?: any[];
  geometry?: any;
}

const TripPlanner: React.FC = () => {
  const [tripData, setTripData] = useState<TripData | null>(null);
  const [showLogBook, setShowLogBook] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const handleGenerateTrip = async (formData: any) => {
    setIsGenerating(true);
    // setError(null);
    try {
      const response = await fetch('https://routeplanner-9.onrender.com/api/plan-trip/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(formData),
      });
      
      if (response.ok) {
        const data = await response.json();
        setTripData(data);
        setShowLogBook(true);
      } else {
        const errorData = await response.json();
        console.error('Failed to generate trip:', errorData);
        alert(`Error: ${errorData.error || 'Failed to generate trip'}`);
      }

      
    } catch (error) {
        console.error('Error generating trip:', error);
        alert('Network error. Please try again later.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateLogBook = async () => {
    if (!tripData) return;
    
    try {
      const response = await fetch('https://routeplanner-9.onrender.com/api/generate-log/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          timeline: tripData.timeline,
          trip_info: tripData
        }),
      });
      
      if (response.ok) {
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = `driver_log_${new Date().toISOString().slice(0, 10)}.pdf`;
        document.body.appendChild(a);
        a.click();
        window.URL.revokeObjectURL(url);
      }
      else {
      const errorData = await response.json();
      alert(`Error generating PDF: ${errorData.error || 'Unknown error'}`);
    }
    } catch (error) {
    console.error('Error generating log book:', error);
    alert('Network error. Please try again later.');
  };
}


  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 py-8">
      <div className="container mx-auto px-4 max-w-7xl">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-3 mb-4">
            <Truck className="h-8 w-8 text-blue-600" />
            <h1 className="text-4xl font-bold text-gray-900">Driver Log Planner</h1>
          </div>
          <p className="text-lg text-gray-600 mb-2">Welcome back, <span className="font-semibold text-blue-600">John Doe</span></p>
          <p className="text-gray-500">Plan your trip and generate compliant log books</p>
        </div>

        {/* Main Content Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-8">
          {/* Left Column - Form */}
          <div className="bg-white rounded-2xl shadow-lg p-6">
            <TripForm 
              onSubmit={handleGenerateTrip}
              isLoading={isGenerating}
            />
          </div>

          {/* Right Column - Log Book */}
          <div className="bg-white rounded-2xl shadow-lg p-6">
            <LogBook 
              tripData={tripData}
              showLogBook={showLogBook}
              onGenerateLogBook={handleGenerateLogBook}
            />
          </div>
        </div>

        {/* Map Section - Full Width */}
        <div className="bg-white rounded-2xl shadow-lg p-6">
          <RouteMap tripData={tripData} />
        </div>
      </div>
    </div>
  );
};

export default TripPlanner;